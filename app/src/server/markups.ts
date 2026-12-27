import { and, asc, count, eq, isNull, max, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@/db/schema";
import { fromOwnPage, readJson } from "./http";
import { softDelete } from "./itemTrash";
import { MATERIAL_ID, materialsFor, parseMaterials, saveMaterials } from "./materials";

/*
 * A site's saved markups, shared by everyone who can open the site.
 *
 *   GET    <base>/markups        everyone who can open the site
 *   POST   <base>/markups        editors only: one new markup, numbered here
 *   PATCH  <base>/markups/<id>   editors only: { name?, description?, color?, opacity?, material? },
 *                                and/or a new shape: { geometry, label, detail } together, with
 *                                baseFt when a volume is to be measured from another base
 *   DELETE <base>/markups/<id>   editors only. The markup is hidden from everyone, and an owner
 *                                can restore it for 30 days (src/server/itemTrash.ts), whoever
 *                                deleted it, a share link included.
 *
 *   PUT    <base>/markups/materials  staff only: the materials stockpiles are labeled with, which
 *                                come with the markups (src/server/materials.ts)
 *
 * <base> is /data/<code> (signed-in members and admins: editors) or
 * /s/<token>/data (share links: editors only when the link's mode is "edit").
 */

type Env = { DB: D1Database };
/**
 * canEdit: may add markups. owner: this caller's key ("u:<user id>" or "s:<share link id>"), kept
 * on the markups they add. manage: signed-in staff, who may change any markup.
 * Anyone else changes only their own.
 */
export type MarkupAccess = {
  code: string;
  canEdit: boolean;
  by: string;
  owner: string;
  manage: boolean;
};

/** Whether this caller may rename, reshape or delete a markup with this owner key. */
export function mayChange(access: Pick<MarkupAccess, "canEdit" | "owner" | "manage">, owner: string | null) {
  return access.canEdit && (access.manage || (owner !== null && owner === access.owner));
}

/** A markup's credit as share-link viewers see it: an email address becomes "Client". */
export function publicBy(by: string): string {
  return by.includes("@") ? "Client" : by;
}

const NOT_YOURS = "Only the person who made this markup, or the site's staff can change it.";

const KINDS = ["Distance", "Area", "Volume", "Marker", "Line"] as const;
const MAX_PER_SITE = 500;
// A markup body: up to 2000 points plus text.
const MAX_JSON_BYTES = 256 * 1024;
const MAX_POINTS = 2000;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 2000;

export async function handleMarkups(
  request: Request,
  env: Env,
  access: MarkupAccess,
  rest: string[],
): Promise<Response> {
  const db = drizzle(env.DB, { schema });
  const site = access.code.toUpperCase();

  if (rest.length === 0 && request.method === "GET") {
    const rows = await db
      .select({
        id: schema.markups.id,
        n: schema.markups.n,
        kind: schema.markups.kind,
        geometry: schema.markups.geometry,
        label: schema.markups.label,
        detail: schema.markups.detail,
        name: schema.markups.name,
        description: schema.markups.description,
        color: schema.markups.color,
        opacity: schema.markups.opacity,
        material: schema.markups.material,
        baseFt: schema.markups.baseFt,
        by: schema.markups.by,
        owner: schema.markups.owner,
        createdAt: schema.markups.createdAt,
      })
      .from(schema.markups)
      .where(and(eq(schema.markups.siteCode, site), isNull(schema.markups.deletedAt)))
      .orderBy(asc(schema.markups.n));
    // Someone with only a share link doesn't see signed-in people's email addresses (audit C-01).
    const viaShareLink = access.owner.startsWith("s:");
    return json({
      canEdit: access.canEdit,
      materials: await materialsFor(env.DB, site, access.manage),
      // `mine`: this caller may change it. The owner key itself stays on the server.
      markups: rows.map(({ owner, ...r }) => ({
        ...r,
        by: viaShareLink ? publicBy(r.by) : r.by,
        geometry: JSON.parse(r.geometry),
        mine: mayChange(access, owner),
      })),
    });
  }

  if (request.method === "PUT" && rest.length === 1 && rest[0] === "materials") {
    if (!access.manage) return text("Only the site's staff can change its materials.", 403);
    if (!fromOwnPage(request)) return text("Forbidden", 403);
    const body = await readJson(request, 64 * 1024);
    if (body instanceof Response) return body;
    const list = parseMaterials(body);
    const rev = (body as { rev?: unknown } | null)?.rev;
    if (!list || typeof rev !== "number" || !Number.isInteger(rev) || rev < 0)
      return text("Not a valid list of materials.", 400);
    if (!(await saveMaterials(env.DB, site, list, rev, access.by)))
      return text("Someone else just changed these materials. Reload the page to see their change, then make yours.", 409);
    return json(await materialsFor(env.DB, site, true));
  }

  if (!["POST", "PATCH", "DELETE"].includes(request.method))
    return text("Method not allowed", 405);
  if (!access.canEdit) return text("This link can't change markups.", 403);
  // Writes come only from the viewer's own fetch: same origin, JSON body. A
  // cross-site form can't send either, so a link or session can't be borrowed.
  if (!fromOwnPage(request)) return text("Forbidden", 403);

  if (request.method === "DELETE" || request.method === "PATCH") {
    const id = rest[0] ?? "";
    if (rest.length !== 1 || !/^[0-9a-f-]{36}$/.test(id))
      return text("Not found", 404);
    const [target] = await db
      .select({ kind: schema.markups.kind, owner: schema.markups.owner })
      .from(schema.markups)
      .where(and(eq(schema.markups.id, id), eq(schema.markups.siteCode, site), isNull(schema.markups.deletedAt)));
    // Deleting one that's already gone succeeds, as before (another tab or person removed it).
    if (!target) return request.method === "DELETE" ? json({ ok: true }) : text("Not found", 404);
    if (!mayChange(access, target.owner)) return text(NOT_YOURS, 403);
    if (request.method === "PATCH") {
      const body = await readJson(request, MAX_JSON_BYTES);
      if (body instanceof Response) return body;
      const fields: Editable & { geometry?: string; label?: string; detail?: string } | null = parseText(body);
      if (!fields) return text("Nothing to change", 400);
      // A moved vertex: the new shape comes with its new label and detail, checked like a new markup
      // of the same kind.
      const b = body as Record<string, unknown>;
      let shape: ReturnType<typeof parseMarkup> = null;
      if (b.geometry !== undefined) {
        shape = parseMarkup({ kind: target.kind, label: b.label, detail: b.detail, geometry: b.geometry });
        if (!shape) return text("Not a valid markup", 400);
        Object.assign(fields, { geometry: JSON.stringify(shape.geometry), label: shape.label, detail: shape.detail });
      }
      // Another base is another volume, so its new label has to come along.
      if (fields.baseFt !== undefined && (!shape || target.kind !== "Volume")) return text("Not a valid markup", 400);
      if (Object.keys(fields).length === 0) return text("Nothing to change", 400);
      const updated = await db
        .update(schema.markups)
        .set(fields)
        .where(and(eq(schema.markups.id, id), eq(schema.markups.siteCode, site), isNull(schema.markups.deletedAt)))
        .returning({
          id: schema.markups.id,
          name: schema.markups.name,
          description: schema.markups.description,
          color: schema.markups.color,
          opacity: schema.markups.opacity,
          material: schema.markups.material,
          baseFt: schema.markups.baseFt,
          label: schema.markups.label,
          detail: schema.markups.detail,
          geometry: schema.markups.geometry,
        });
      if (!updated.length) return text("Not found", 404);
      const [u] = updated;
      return json({ ...u, geometry: JSON.parse(u.geometry) });
    }
    await softDelete(env.DB, "markup", site, id, access.by);
    return json({ ok: true });
  }

  if (rest.length !== 0) return text("Not found", 404);
  const body = await readJson(request, MAX_JSON_BYTES);
  if (body instanceof Response) return body;
  const input = parseMarkup(body);
  const extra = parseText(body);
  if (!input || !extra) return text("Not a valid markup", 400);

  const [stats] = await db
    // Deleted markups don't count toward the limit, but they keep their numbers: one that is
    // restored must not share its number with a newer one.
    .select({ count: count(sql`CASE WHEN ${schema.markups.deletedAt} IS NULL THEN 1 END`), top: max(schema.markups.n) })
    .from(schema.markups)
    .where(eq(schema.markups.siteCode, site));
  const top = stats?.top ?? 0;
  if ((stats?.count ?? 0) >= MAX_PER_SITE)
    return text(`A site holds at most ${MAX_PER_SITE} markups.`, 409);

  const row = {
    id: crypto.randomUUID(),
    siteCode: site,
    n: top + 1,
    kind: input.kind,
    geometry: JSON.stringify(input.geometry),
    label: input.label,
    detail: input.detail,
    name: extra.name ?? "",
    description: extra.description ?? "",
    color: extra.color ?? "",
    opacity: extra.opacity ?? 100,
    material: extra.material ?? "",
    baseFt: (input.kind === "Volume" ? extra.baseFt : null) ?? null,
    by: access.by,
    owner: access.owner,
  };
  await db.insert(schema.markups).values(row);
  const { siteCode: _site, owner: _owner, ...saved } = row;
  const by = access.owner.startsWith("s:") ? publicBy(saved.by) : saved.by;
  return json({ ...saved, by, geometry: input.geometry, mine: true }, 201);
}


type Editable = { name?: string; description?: string; color?: string; opacity?: number; material?: string; baseFt?: number | null };

/** The optional name, description, color, opacity, material and base; null when any is the wrong type or out of range. */
function parseText(body: unknown): Editable | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const out: Editable = {};
  if (b.color !== undefined) {
    // "" puts the viewer's default color back.
    if (typeof b.color !== "string" || !/^(#[0-9a-f]{6})?$/i.test(b.color)) return null;
    out.color = b.color.toLowerCase();
  }
  if (b.opacity !== undefined) {
    if (typeof b.opacity !== "number" || !Number.isInteger(b.opacity) || b.opacity < 10 || b.opacity > 100)
      return null;
    out.opacity = b.opacity;
  }
  if (b.material !== undefined) {
    if (typeof b.material !== "string" || (b.material !== "" && !MATERIAL_ID.test(b.material))) return null;
    out.material = b.material;
  }
  if (b.baseFt !== undefined) {
    if (b.baseFt !== null && (typeof b.baseFt !== "number" || !Number.isFinite(b.baseFt) || Math.abs(b.baseFt) > MAX_Z)) return null;
    out.baseFt = b.baseFt as number | null;
  }
  if (b.name !== undefined) {
    if (typeof b.name !== "string" || b.name.trim().length > MAX_NAME) return null;
    out.name = b.name.trim();
  }
  if (b.description !== undefined) {
    if (typeof b.description !== "string" || b.description.length > MAX_DESCRIPTION) return null;
    out.description = b.description.trim();
  }
  return out;
}

// [lon, lat] from the 2D map, or [lon, lat, z] picked in 3D (z: height in the site's vertical units).
type Coord = [number, number] | [number, number, number];
type Geometry =
  | { type: "Point"; coordinates: Coord }
  | { type: "LineString"; coordinates: Coord[] }
  | { type: "Polygon"; coordinates: Coord[][] };

const MAX_Z = 100_000; // well past any US site's height, in ft or m

/** A markup to save; null when anything is missing, the wrong type or out of range. */
export function parseMarkup(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const kind = KINDS.find((k) => k === b.kind);
  const label = typeof b.label === "string" ? b.label.trim() : "";
  const detail = typeof b.detail === "string" ? b.detail.trim() : "";
  if (!kind || !label || label.length > 80 || detail.length > 1000) return null;
  const g = b.geometry as Record<string, unknown> | undefined;
  if (!g || typeof g !== "object") return null;
  const isPoint = (p: unknown): p is number[] =>
    Array.isArray(p) &&
    (p.length === 2 || p.length === 3) &&
    p.every((v) => typeof v === "number" && Number.isFinite(v)) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90 &&
    (p.length === 2 || Math.abs(p[2]) <= MAX_Z);
  // Heights are kept only when every point has one; a mix is stored as plain [lon, lat].
  const line = (c: unknown, min: number): Coord[] | null => {
    if (!Array.isArray(c) || c.length < min || c.length > MAX_POINTS || !c.every(isPoint)) return null;
    const pts = c as number[][];
    const withZ = pts.every((p) => p.length === 3);
    return pts.map((p) => (withZ ? [p[0], p[1], p[2]] : [p[0], p[1]]) as Coord);
  };
  let geometry: Geometry | null = null;
  if (g.type === "Point" && kind === "Marker") {
    const c = line([g.coordinates], 1);
    if (c) geometry = { type: "Point", coordinates: c[0] };
  } else if (g.type === "LineString" && (kind === "Distance" || kind === "Line")) {
    const c = line(g.coordinates, 2);
    if (c) geometry = { type: "LineString", coordinates: c };
  } else if (g.type === "Polygon" && (kind === "Area" || kind === "Volume")) {
    const rings = g.coordinates;
    const outer = Array.isArray(rings) && rings.length === 1 ? line(rings[0], 4) : null;
    if (outer) geometry = { type: "Polygon", coordinates: [outer] };
  }
  return geometry ? { kind, label, detail, geometry } : null;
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
