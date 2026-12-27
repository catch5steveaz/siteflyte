// Companies: a client with several sites ("GFT Ready Mix": Plant 3, Plant 4, Plant 6), and the
// share links that open all of them with no sign-in (src/server/data.ts, /c/<token>).
//
// A site is in one company or none. A company link shows whatever sites are in the company when
// it is used, so adding a site to a company shows it to everyone who has one of its links.
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@/db/schema";
import { listFlights } from "./data";
import { companyKey } from "./materials";
import { listReports } from "./reports";
import { sourceUrl } from "./settings";
import { siteLocation } from "./siteLocation";

type Env = { DB: D1Database; files: R2Bucket; SOURCE_URL?: string };
export type CompanyLink = typeof schema.companyLinks.$inferSelect;

/** The working link with this token hash, or null when there is none, it is off, or it ran out. */
export async function findCompanyLink(
  db: D1Database,
  tokenHash: string,
  after: (work: Promise<unknown>) => void,
  now = Date.now(),
): Promise<CompanyLink | null> {
  const link = await drizzle(db, { schema }).query.companyLinks.findFirst({
    where: eq(schema.companyLinks.tokenHash, tokenHash),
  });
  if (!link || !link.enabled) return null;
  if (link.expiresAt && Date.parse(link.expiresAt) < now) return null;
  if (now - (link.lastUsedAt ? Date.parse(link.lastUsedAt) : 0) >= 60_000)
    after(
      db
        .prepare(`UPDATE company_links SET last_used_at = ? WHERE id = ?`)
        .bind(new Date(now).toISOString(), link.id)
        .run()
        .catch(() => console.warn("Could not record company link usage")),
    );
  return link;
}

/** Is this site in this company right now? */
export async function inCompany(
  db: D1Database,
  companyId: string,
  code: string,
): Promise<boolean> {
  return !!(await db
    .prepare(`SELECT 1 FROM sites WHERE code = ? AND company_id = ?`)
    .bind(code.toUpperCase(), companyId)
    .first());
}

/** What a company link's page shows: the company's sites, and their reports if the link sees them. */
export async function companyPage(
  env: Env,
  link: Pick<CompanyLink, "companyId">,
  withReports: boolean,
) {
  const db = drizzle(env.DB, { schema });
  const company = await db.query.companies.findFirst({
    where: eq(schema.companies.id, link.companyId),
  });
  const rows = await db
    .select()
    .from(schema.sites)
    .where(eq(schema.sites.companyId, link.companyId))
    .orderBy(asc(schema.sites.name));
  const photos = await env.DB.prepare(
    `SELECT p.site_code AS code, count(*) AS n FROM panoramas p JOIN sites s ON s.code = p.site_code
     WHERE s.company_id = ? AND p.kind = 'photo' AND p.ready = 1 AND p.deleted_at IS NULL GROUP BY p.site_code`,
  )
    .bind(link.companyId)
    .all<{ code: string; n: number }>();
  const photoCount = new Map(photos.results.map((r) => [r.code, r.n]));
  const sites = [];
  for (const s of rows) {
    const code = s.code.toLowerCase();
    const [flights, reports] = await Promise.all([
      listFlights(env, code),
      withReports ? listReports(env.DB, code) : [],
    ]);
    const last = flights.at(-1);
    sites.push({
      code,
      name: s.name,
      place: s.place,
      center: siteLocation(s.dsmGrid)?.center ?? null,
      flights: flights.length,
      latest: last ? { dir: String(last.dir), date: String(last.date) } : null,
      photos: photoCount.get(s.code) ?? 0,
      reports,
    });
  }
  return { name: company?.name ?? "", sites, sourceUrl: sourceUrl(env) };
}

/** A company with this name already, whatever its capitals. */
export async function companyNamed(
  db: D1Database,
  name: string,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM companies WHERE name = ? COLLATE NOCASE`)
    .bind(name)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * Removes a company with no sites, its links and its materials. False when it still has a site: the sites are
 * moved out first, so nothing disappears with it.
 */
export async function removeCompany(
  db: D1Database,
  id: string,
): Promise<boolean> {
  const empty = `NOT EXISTS (SELECT 1 FROM sites WHERE company_id = ?1)`;
  const [, , gone] = await db.batch([
    db
      .prepare(`DELETE FROM company_links WHERE company_id = ?1 AND ${empty}`)
      .bind(id),
    db
      .prepare(`DELETE FROM material_lists WHERE owner = ?2 AND ${empty}`)
      .bind(id, companyKey(id)),
    db
      .prepare(`DELETE FROM companies WHERE id = ?1 AND ${empty} RETURNING id`)
      .bind(id),
  ]);
  return gone.results.length > 0;
}

/** Every company with its links, for signed-in staff. The tokens are never stored, so never shown. */
export async function listCompanies(d1: D1Database) {
  const db = drizzle(d1, { schema });
  const [companies, links, sites] = await Promise.all([
    db
      .select({ id: schema.companies.id, name: schema.companies.name })
      .from(schema.companies),
    db
      .select()
      .from(schema.companyLinks)
      .orderBy(asc(schema.companyLinks.createdAt)),
    db
      .select({
        code: schema.sites.code,
        name: schema.sites.name,
        place: schema.sites.place,
        companyId: schema.sites.companyId,
      })
      .from(schema.sites)
      .orderBy(asc(schema.sites.name)),
  ]);
  return companies
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({
      ...c,
      sites: sites
        .filter((s) => s.companyId === c.id)
        .map(({ companyId: _c, ...s }) => s),
      links: links
        .filter((l) => l.companyId === c.id)
        .map((l) => ({
          id: l.id,
          label: l.label,
          mode: l.mode,
          enabled: l.enabled,
          expiresAt: l.expiresAt,
          expired: l.expiresAt !== null && Date.parse(l.expiresAt) < Date.now(),
          lastUsedAt: l.lastUsedAt,
        })),
    }));
}

/** The company with this id, or an error a person can read. */
export async function requireCompany(d1: D1Database, id: string) {
  const row = await drizzle(d1, { schema }).query.companies.findFirst({
    where: eq(schema.companies.id, id),
  });
  if (!row) throw new Error("That company no longer exists.");
  return row;
}
