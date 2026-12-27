import { createServerFn } from "@tanstack/react-start";
import { ensureOwnerMiddleware, ensureUserMiddleware } from "@/server/middleware";
import { env } from "cloudflare:workers";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { companies, shareLinks, siteEvents, sites } from "@/db/schema";
import { isOwner, siteAccess } from "@/server/access";
import { requireCompany } from "@/server/companies";
import { hashToken, listFlights, newShareToken, shareExpiry } from "@/server/data";
import { takeListAlong } from "@/server/materials";
import type { AppUser } from "@/server/session";
import { dbTime, setSiteClosed } from "@/server/siteClosed";
import { listDeletedItems, purgeItem, restoreItem } from "@/server/itemTrash";
import { listTrash, purgeFlightNow, restoreFlight } from "@/server/trash";
import { canResetCrs, resetSiteCrs } from "@/server/siteCrs";
import { siteCodeFor } from "@/server/siteCode";
import { clearLeftovers, removeBlockers, removeSite as removeSiteNow } from "@/server/siteRemove";
import { viewsBySite } from "@/server/siteViews";
import { siteLocation } from "@/server/siteLocation";

const codeInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4}$/, "A site code is 4 letters or digits"),
});

/** Which company a site is in (null for none) and where it is, in words. */
const placing = {
  companyId: z.string().uuid().nullable().default(null),
  place: z.string().trim().max(80).default(""),
};

/** Signed-in staff manage every site that exists. */
async function requireManager(user: AppUser, code: string) {
  if (!(await siteAccess(env, user, code)).manage)
    throw new Error("You can't manage this site.");
}

/** The site a share link belongs to, checked against requireManager. */
async function requireShareManager(user: AppUser, id: string) {
  const share = await db.query.shareLinks.findFirst({ where: eq(shareLinks.id, id) });
  if (!share) throw new Error("That link no longer exists.");
  await requireManager(user, share.siteCode);
}

/** Every site, for signed-in staff. */
export const getSites = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => {
    const rows = await db.select().from(sites).orderBy(asc(sites.code));
    const names = new Map((await db.select().from(companies)).map((c) => [c.id, c.name]));
    const views = await viewsBySite(env.DB);
    // listFlights already fans out within each site; avoid multiplying that by every site.
    const withFlights = [];
    for (const s of rows) {
      const flights = await listFlights(env, s.code.toLowerCase());
      const last = flights.at(-1);
      withFlights.push({
        code: s.code,
        name: s.name,
        // `client` is the free text older sites were given, before there were companies.
        client: (s.companyId && names.get(s.companyId)) || s.client,
        companyId: s.companyId,
        place: s.place,
        closedAt: s.closedAt,
        // Visits from share links, and the last day with one (src/server/siteViews.ts).
        views: views.get(s.code)?.views ?? 0,
        lastViewed: views.get(s.code)?.last ?? null,
        flights: flights.length,
        latest: last ? String(last.date) : null,
        // A new upload for the same date is a new address, so no browser shows the old picture.
        thumb: last
          ? `/data/${s.code.toLowerCase()}/${String(last.dir)}/thumb.jpg?v=${encodeURIComponent(String(last.publishedAt ?? ""))}`
          : null,
        // A new site's map has no Manage link until it has a flight, so the list carries one.
        location: siteLocation(s.dsmGrid),
        manage: true,
      });
    }
    return {
      owner: isOwner(user),
      email: user.email,
      sites: withFlights,
      companies: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

export const createSite = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(
    z.object({
      name: z
        .string()
        .trim()
        .min(2, "Type the project's name first.")
        .max(120, "A project name is at most 120 characters."),
      ...placing,
    }),
  )
  .handler(async ({ data, context: { user } }) => {
    // Codes of removed sites are left alone too: old links and backups may still name them.
    const [now, ever] = await Promise.all([
      db.select({ code: sites.code }).from(sites),
      db.selectDistinct({ code: siteEvents.siteCode }).from(siteEvents),
    ]);
    const code = siteCodeFor(
      data.name,
      new Set([...now, ...ever].map((s) => s.code.toUpperCase())),
    );
    if (data.companyId) await requireCompany(env.DB, data.companyId);
    await clearLeftovers(env, code);
    // The site and its "created" event go in together: the count of sites for a month is
    // worked out from site_events (scripts/sites-lib.mjs).
    const at = dbTime(new Date());
    await db.batch([
      db.insert(sites).values({
        code,
        name: data.name,
        companyId: data.companyId,
        place: data.place,
        createdBy: user.email,
        createdAt: at,
      }),
      db.insert(siteEvents).values({ siteCode: code, kind: "created", at, by: user.email }),
    ]);
    return { code };
  });

/** A site's name, company and place. Moving it to a company shows it to that company's links. */
export const updateSite = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(codeInput.extend({ name: z.string().trim().min(2).max(120), ...placing }))
  .handler(async ({ data, context: { user } }) => {
    await requireManager(user, data.code);
    if (data.companyId) await requireCompany(env.DB, data.companyId);
    const before = await db.query.sites.findFirst({ where: eq(sites.code, data.code.toUpperCase()) });
    await db
      .update(sites)
      .set({ name: data.name, companyId: data.companyId, place: data.place })
      .where(eq(sites.code, data.code.toUpperCase()));
    if (data.companyId && !before?.companyId) await takeListAlong(env.DB, data.code, data.companyId);
    return { ok: true };
  });

/** What this site's share links (and its company's) can use: only the switches sent change. */
export const setClientTools = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(codeInput.extend({ cutFill: z.boolean().optional(), compareVolumes: z.boolean().optional(), stockValues: z.boolean().optional() }))
  .handler(async ({ data, context: { user } }) => {
    await requireManager(user, data.code);
    if (Object.values({ ...data, code: undefined }).every((v) => v === undefined)) return { ok: true };
    await db
      .update(sites)
      .set({ clientCutFill: data.cutFill, clientCompareVolumes: data.compareVolumes, clientStockValues: data.stockValues })
      .where(eq(sites.code, data.code.toUpperCase()));
    return { ok: true };
  });

/** One site, for the site page. Unknown and not-yours look the same. */
export const getSite = createServerFn()
  .middleware([ensureUserMiddleware])
  .validator(codeInput)
  .handler(async ({ data, context: { user } }) => {
    const code = data.code.toUpperCase();
    const access = await siteAccess(env, user, code);
    if (!access.open) return { found: false as const };
    const site = (await db.query.sites.findFirst({
      where: eq(sites.code, code),
    }))!;
    const flights = await listFlights(env, code.toLowerCase());
    const manage = access.manage;
    return {
      found: true as const,
      manage,
      // Only an owner may close or reopen a site.
      owner: isOwner(user),
      site: { code: site.code, name: site.name, client: site.client, companyId: site.companyId, place: site.place, closedAt: site.closedAt, clientCutFill: site.clientCutFill, clientCompareVolumes: site.clientCompareVolumes, clientStockValues: site.clientStockValues },
      companies: await db.select({ id: companies.id, name: companies.name }).from(companies).orderBy(asc(companies.name)),
      flights: flights.map((f) => ({
        dir: String(f.dir),
        date: String(f.date),
        label: String(f.label ?? ""),
        layers: (f.layers as string[]) ?? [],
        // Live in 2D while the 3D converts, or after the 3D failed (the converter writes these).
        partial: f.partial === true,
        failed3d: f.failed3d === true,
        lidarMap: f.lidarMap === true,
      })),
      // The site's coordinate system, for the owner's "Reset coordinate system".
      crs: site.crsCode
        ? {
            code: site.crsCode,
            name: site.crsName || site.crsCode,
            canReset: manage && (await canResetCrs(env, code)),
            // For DXF plans and project coordinates (WET-75), worked out in the browser.
            proj4: site.crsProj4 || null,
            unit: (["ftUS", "ft", "m"].includes(site.crsUnit ?? "") ? site.crsUnit : null) as "ftUS" | "ft" | "m" | null,
            bounds: siteLocation(site.dsmGrid)?.bounds ?? null,
          }
        : null,
      // What an owner must delete before the site can be removed; null when that isn't offered.
      removeBlockers: isOwner(user) && !site.closedAt ? await removeBlockers(env, code) : null,
      // Deleted flights that can still be restored (owners restore; staff see the list).
      trash: manage ? await listTrash(db, code) : [],
      // Deleted photos, videos, plans and markups, restorable the same way.
      deletedItems: manage ? await listDeletedItems(env.DB, code) : [],
      shares: manage
        ? await db
            .select({
              id: shareLinks.id,
              label: shareLinks.label,
              mode: shareLinks.mode,
              enabled: shareLinks.enabled,
              expiresAt: shareLinks.expiresAt,
              createdAt: shareLinks.createdAt,
              lastUsedAt: shareLinks.lastUsedAt,
            })
            .from(shareLinks)
            .where(eq(shareLinks.siteCode, code))
            .orderBy(desc(shareLinks.createdAt))
        : [],
    };
  });

/**
 * Closes a site (it stays online, read-only) or reopens it. Owners only: whoever runs the copy
 * for someone else counts open sites.
 */
export const closeSite = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(codeInput.extend({ closed: z.boolean() }))
  .handler(async ({ data, context: { user } }) => {
    return { closedAt: await setSiteClosed(env.DB, data.code, data.closed, new Date(), user.email) };
  });

/**
 * Removes an empty site for good (src/server/siteRemove.ts refuses one with anything on it).
 * Owners only.
 */
export const removeSite = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(codeInput)
  .handler(async ({ data, context: { user } }) => {
    await removeSiteNow(env, data.code, user.email);
    return { ok: true };
  });

/**
 * Removes a site's coordinate system, so the next flight uploaded sets it. Owners only, and
 * only while the site has no flights (src/server/siteCrs.ts enforces it).
 */
export const resetCoordinateSystem = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(codeInput)
  .handler(async ({ data }) => {
    await resetSiteCrs(env, data.code);
    return { ok: true };
  });

const trashInput = codeInput.extend({ id: z.string().uuid() });

/** Puts a deleted flight back (src/server/trash.ts). Owners only. */
export const restoreDeletedFlight = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(trashInput)
  .handler(async ({ data }) => {
    await restoreFlight(env, db, data.code, data.id);
    return { ok: true };
  });

/** Removes a deleted flight for good, ahead of its 30 days. Owners only. */
export const purgeDeletedFlight = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(trashInput)
  .handler(async ({ data }) => {
    await purgeFlightNow(env, db, data.code, data.id);
    return { ok: true };
  });

/**
 * Puts a deleted photo, panorama, video, plan or markup back (src/server/itemTrash.ts).
 * Owners only.
 */
export const restoreDeletedItem = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(trashInput.extend({ source: z.enum(["media", "plan", "markup", "issue", "report"]) }))
  .handler(async ({ data }) => {
    await restoreItem(env.DB, data.source, data.code, data.id);
    return { ok: true };
  });

/** Removes a deleted photo, panorama, video, plan or markup for good, ahead of its 30 days. Owners only. */
export const purgeDeletedItem = createServerFn({ method: "POST" })
  .middleware([ensureOwnerMiddleware])
  .validator(trashInput.extend({ source: z.enum(["media", "plan", "markup", "issue", "report"]) }))
  .handler(async ({ data }) => {
    await purgeItem(env, data.source, data.code, data.id);
    return { ok: true };
  });

/**
 * A new share link. "view" sees the site and its saved markups; "edit" may
 * also save and delete markups; "public" sees the map, photos and videos only.
 * `days` is how long it lasts: a number of days, or "never" for a link with no expiry. Left
 * out, the link lasts one year (shareExpiry in src/server/data.ts).
 * The token is returned once and never stored.
 */
export const createShare = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(
    codeInput.extend({
      label: z.string().trim().min(1).max(80),
      mode: z.enum(["view", "edit", "public"]).default("view"),
      days: z.union([z.number().int().min(1).max(3650), z.literal("never")]).optional(),
    }),
  )
  .handler(async ({ data, context: { user } }) => {
    await requireManager(user, data.code);
    const token = newShareToken();
    await db.insert(shareLinks).values({
      id: crypto.randomUUID(),
      siteCode: data.code.toUpperCase(),
      tokenHash: await hashToken(token),
      label: data.label,
      mode: data.mode,
      expiresAt: shareExpiry(data.days),
      createdBy: user.email,
    });
    return { path: `/s/${token}` };
  });

export const setShareEnabled = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(z.object({ id: z.string().uuid(), enabled: z.boolean() }))
  .handler(async ({ data, context: { user } }) => {
    await requireShareManager(user, data.id);
    await db
      .update(shareLinks)
      .set({ enabled: data.enabled })
      .where(eq(shareLinks.id, data.id));
    return { ok: true };
  });

export const deleteShare = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context: { user } }) => {
    await requireShareManager(user, data.id);
    await db.delete(shareLinks).where(eq(shareLinks.id, data.id));
    return { ok: true };
  });
