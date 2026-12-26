import { and, asc, count, eq, isNull, max, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@/db/schema";
import { fromOwnPage, readJson } from "./http";
import { softDelete } from "./itemTrash";
import { mayChange, publicBy, type MarkupAccess } from "./markups";

/*
 * Issues marked on a site's photos: a box on the photo, a severity (1 minor to 5 critical)
 * and a description. The same people see and change them as markups (src/server/markups.ts).
 *
 *   GET    <base>/issues        everyone who can see markups
 *   POST   <base>/issues        editors: { photoId, x, y, w, h, severity, description? }
 *   PATCH  <base>/issues/<id>   its maker or staff: { severity?, description? } and/or a new box
 *   DELETE <base>/issues/<id>   its maker or staff; an owner can restore it for 30 days
 *
 * The box is in fractions of the photo (0-1) from its top left corner, so it fits every copy
 * of the photo whatever its size. Issues of a deleted photo are hidden with it.
 */

type Env = { DB: D1Database };

const MAX_PER_SITE = 2000;
const MAX_JSON_BYTES = 16 * 1024;
const MAX_DESCRIPTION = 2000;
// Smaller than this (of the photo's side) is a stray click, not a box.
const MIN_SIDE = 0.002;
const ID = /^[0-9a-f-]{36}$/;
const NOT_YOURS =
  "Only the person who marked this issue, or the site's staff can change it.";

const t = schema.photoIssues;
const columns = {
  id: t.id,
  photoId: t.photoId,
  n: t.n,
  x: t.x,
  y: t.y,
  w: t.w,
  h: t.h,
  severity: t.severity,
  description: t.description,
  by: t.by,
  owner: t.owner,
  createdAt: t.createdAt,
};
type Row = { by: string; owner: string };

/** An issue as this caller sees it: no owner key, and no email address over a share link. */
function shown<T extends Row>(access: MarkupAccess, { owner, ...r }: T) {
  return {
    ...r,
    by: access.owner.startsWith("s:") ? publicBy(r.by) : r.by,
    mine: mayChange(access, owner),
  };
}

export async function handleIssues(
  request: Request,
  env: Env,
  access: MarkupAccess,
  rest: string[],
): Promise<Response> {
  const db = drizzle(env.DB, { schema });
  const site = access.code.toUpperCase();

  if (rest.length === 0 && request.method === "GET") {
    const rows = await db
      .select(columns)
      .from(t)
      .innerJoin(
        schema.panoramas,
        and(
          eq(schema.panoramas.id, t.photoId),
          eq(schema.panoramas.siteCode, site),
          isNull(schema.panoramas.deletedAt),
        ),
      )
      .where(and(eq(t.siteCode, site), isNull(t.deletedAt)))
      .orderBy(asc(t.n));
    return json({
      canEdit: access.canEdit,
      issues: rows.map((r) => shown(access, r)),
    });
  }

  if (!["POST", "PATCH", "DELETE"].includes(request.method))
    return text("Method not allowed", 405);
  if (!access.canEdit) return text("This link can't mark issues.", 403);
  if (!fromOwnPage(request)) return text("Forbidden", 403);

  if (request.method === "POST") {
    if (rest.length !== 0) return text("Not found", 404);
    const body = await readJson(request, MAX_JSON_BYTES);
    if (body instanceof Response) return body;
    const input = parseIssue(body);
    const photoId = (body as { photoId?: unknown } | null)?.photoId;
    if (
      !input?.box ||
      input.severity === undefined ||
      typeof photoId !== "string" ||
      !ID.test(photoId)
    )
      return text("Not a valid issue", 400);
    const photo = await db.query.panoramas.findFirst({
      columns: { id: true },
      where: and(
        eq(schema.panoramas.id, photoId),
        eq(schema.panoramas.siteCode, site),
        eq(schema.panoramas.kind, "photo"),
        eq(schema.panoramas.ready, true),
        isNull(schema.panoramas.deletedAt),
      ),
    });
    if (!photo) return text("That photo is no longer on this site.", 404);
    const [stats] = await db
      .select({ live: count(sql`CASE WHEN ${t.deletedAt} IS NULL THEN 1 END`) })
      .from(t)
      .where(eq(t.siteCode, site));
    if ((stats?.live ?? 0) >= MAX_PER_SITE)
      return text(`A site holds at most ${MAX_PER_SITE} issues.`, 409);
    const [saved] = await db
      .insert(t)
      .values({
        id: crypto.randomUUID(),
        siteCode: site,
        photoId,
        // Numbered in the statement itself, deleted ones included, so no two share a number.
        n: sql`(SELECT coalesce(${max(t.n)}, 0) + 1 FROM ${t} WHERE ${t.siteCode} = ${site})`,
        ...input.box,
        severity: input.severity,
        description: input.description ?? "",
        by: access.by,
        owner: access.owner,
      })
      .returning(columns);
    return json(shown(access, saved), 201);
  }

  const id = rest[0] ?? "";
  if (rest.length !== 1 || !ID.test(id)) return text("Not found", 404);
  const live = and(eq(t.id, id), eq(t.siteCode, site), isNull(t.deletedAt));
  const [target] = await db.select({ owner: t.owner }).from(t).where(live);
  if (!target)
    return request.method === "DELETE"
      ? json({ ok: true })
      : text("Not found", 404);
  if (!mayChange(access, target.owner)) return text(NOT_YOURS, 403);
  if (request.method === "DELETE") {
    await softDelete(env.DB, "issue", site, id, access.by);
    return json({ ok: true });
  }
  const body = await readJson(request, MAX_JSON_BYTES);
  if (body instanceof Response) return body;
  const input = parseIssue(body);
  if (!input) return text("Not a valid issue", 400);
  const { box, ...fields } = input;
  const change = { ...fields, ...box };
  if (Object.keys(change).length === 0) return text("Nothing to change", 400);
  const [updated] = await db
    .update(t)
    .set(change)
    .where(live)
    .returning(columns);
  return updated ? json(shown(access, updated)) : text("Not found", 404);
}

type Box = { x: number; y: number; w: number; h: number };

/** The parts of an issue that are there; null when any is the wrong type or out of range. */
export function parseIssue(
  body: unknown,
): { box?: Box; severity?: number; description?: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const out: { box?: Box; severity?: number; description?: string } = {};
  if (b.severity !== undefined) {
    if (
      typeof b.severity !== "number" ||
      !Number.isInteger(b.severity) ||
      b.severity < 1 ||
      b.severity > 5
    )
      return null;
    out.severity = b.severity;
  }
  if (b.description !== undefined) {
    if (
      typeof b.description !== "string" ||
      b.description.length > MAX_DESCRIPTION
    )
      return null;
    out.description = b.description.trim();
  }
  const side = [b.x, b.y, b.w, b.h];
  if (side.some((v) => v !== undefined)) {
    if (
      !side.every(
        (v): v is number =>
          typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1,
      )
    )
      return null;
    const [x, y, w, h] = side;
    if (w < MIN_SIDE || h < MIN_SIDE || x + w > 1.000001 || y + h > 1.000001)
      return null;
    out.box = { x, y, w, h };
  }
  return out;
}

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function text(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain" },
  });
}
