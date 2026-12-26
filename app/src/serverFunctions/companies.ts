import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { companies, companyLinks } from "@/db/schema";
import {
  companyNamed,
  listCompanies,
  removeCompany,
  requireCompany,
} from "@/server/companies";
import { hashToken, newShareToken, shareExpiry } from "@/server/data";
import { ensureUserMiddleware } from "@/server/middleware";

// Companies and their share links. Signed-in staff manage them, like a site's own share links.

const id = z.object({ id: z.string().uuid() });
const name = z.object({ name: z.string().trim().min(2, "Type the company's name first.").max(80, "A company name is at most 80 characters.") });

export const getCompanies = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async () => ({ companies: await listCompanies(env.DB) }));

export const createCompany = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(name)
  .handler(async ({ data, context: { user } }) => {
    if (await companyNamed(env.DB, data.name))
      throw new Error(`${data.name} is already on the list.`);
    const row = {
      id: crypto.randomUUID(),
      name: data.name,
      createdBy: user.email,
    };
    await db.insert(companies).values(row);
    return { id: row.id };
  });

export const renameCompany = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(id.extend(name.shape))
  .handler(async ({ data }) => {
    await requireCompany(env.DB, data.id);
    const other = await companyNamed(env.DB, data.name);
    if (other && other !== data.id)
      throw new Error(`${data.name} is already on the list.`);
    await db
      .update(companies)
      .set({ name: data.name })
      .where(eq(companies.id, data.id));
    return { ok: true };
  });

export const deleteCompany = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(id)
  .handler(async ({ data }) => {
    const company = await requireCompany(env.DB, data.id);
    if (!(await removeCompany(env.DB, data.id)))
      throw new Error(
        `${company.name} still has sites. Move them to another company first, on each site's Manage page.`,
      );
    return { ok: true };
  });

/** A new link to all of a company's sites. The token is returned once and never stored. */
export const createCompanyLink = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(
    id.extend({
      label: z.string().trim().min(1).max(80),
      mode: z.enum(["view", "edit", "public"]),
      days: z.union([z.number().int().min(1).max(3650), z.literal("never")]),
    }),
  )
  .handler(async ({ data, context: { user } }) => {
    await requireCompany(env.DB, data.id);
    const token = newShareToken();
    await db.insert(companyLinks).values({
      id: crypto.randomUUID(),
      companyId: data.id,
      tokenHash: await hashToken(token),
      label: data.label,
      mode: data.mode,
      expiresAt: shareExpiry(data.days),
      createdBy: user.email,
    });
    return { path: `/c/${token}` };
  });

export const setCompanyLinkEnabled = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(id.extend({ enabled: z.boolean() }))
  .handler(async ({ data }) => {
    await db
      .update(companyLinks)
      .set({ enabled: data.enabled })
      .where(eq(companyLinks.id, data.id));
    return { ok: true };
  });

export const deleteCompanyLink = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator(id)
  .handler(async ({ data }) => {
    await db.delete(companyLinks).where(eq(companyLinks.id, data.id));
    return { ok: true };
  });
