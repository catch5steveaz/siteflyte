import { and, desc, eq, isNull, count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@/db/schema";
import { fromOwnPage, readJson } from "./http";
import { softDelete } from "./itemTrash";

/*
 * Report files filed under a site, such as the stockpile reports Virtual Surveyor makes.
 *
 *   GET    <base>/reports                     staff, and share links that see markups
 *   GET    <base>/reports/<id>/<file name>    the file (?download=1 saves it instead of showing it)
 *   PUT    /data/<code>/reports/<id>?title=…&date=YYYY-MM-DD&file=<file name>
 *                                             staff: a new report, the file as the body. The page
 *                                             makes the id, so sending it twice adds it once.
 *   PATCH  /data/<code>/reports/<id>          staff: { title?, date? }
 *   DELETE /data/<code>/reports/<id>          staff; an owner can restore it for 30 days
 *
 * A file never changes once stored: a corrected report is a new one.
 */

type Env = { DB: D1Database; files: R2Bucket };
export type ReportAccess = { code: string; admin: boolean; by: string };

// Cloudflare refuses requests over 100 MB.
export const MAX_REPORT_MB = 90;
const MAX_PER_SITE = 500;
const ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// The kinds of file taken, and how each is served. Only a PDF opens in the browser; the rest are
// saved, so nothing uploaded here ever runs as a page.
export const REPORT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  csv: "text/csv; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  dxf: "application/octet-stream",
  kml: "application/octet-stream",
  kmz: "application/octet-stream",
  xml: "application/octet-stream",
  zip: "application/zip",
};

const t = schema.siteReports;
const columns = {
  id: t.id,
  title: t.title,
  fileName: t.fileName,
  size: t.size,
  date: t.date,
};
const key = (code: string, id: string) =>
  `sites/${code.toLowerCase()}/reports/${id}/file`;
const extension = (name: string) =>
  /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? "";

/** A real calendar day, "2026-10-13". */
export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return (
    !Number.isNaN(d.getTime()) &&
    d.toISOString().slice(0, 10) === v &&
    v >= "2000-01-01"
  );
}
const titleOf = (v: unknown) =>
  typeof v === "string" && v.trim() && v.trim().length <= 120 ? v.trim() : null;

export async function hasReports(
  db: D1Database,
  code: string,
): Promise<boolean> {
  return !!(await db
    .prepare(
      `SELECT 1 FROM site_reports WHERE site_code = ? AND deleted_at IS NULL LIMIT 1`,
    )
    .bind(code.toUpperCase())
    .first());
}

/** A site's reports, newest first. */
export function listReports(db: D1Database, code: string) {
  return drizzle(db, { schema })
    .select(columns)
    .from(t)
    .where(and(eq(t.siteCode, code.toUpperCase()), isNull(t.deletedAt)))
    .orderBy(desc(t.date), desc(t.createdAt), t.title);
}

export async function handleReports(
  request: Request,
  env: Env,
  access: ReportAccess,
  rest: string[],
): Promise<Response> {
  const db = drizzle(env.DB, { schema });
  const site = access.code.toUpperCase();
  const { method } = request;
  const url = new URL(request.url);
  const id = rest[0] ?? "";
  const live = and(eq(t.id, id), eq(t.siteCode, site), isNull(t.deletedAt));

  if (method === "GET" || method === "HEAD") {
    if (rest.length === 0)
      return json({
        canUpload: access.admin,
        reports: await listReports(env.DB, site),
      });
    if (rest.length > 2 || !ID.test(id)) return text("Not found", 404);
    const [row] = await db.select(columns).from(t).where(live);
    const obj = row && (await env.files.get(key(site, id)));
    if (!row || !obj) return text("Not found", 404);
    const ext = extension(row.fileName);
    const show = ext === "pdf" && !url.searchParams.has("download");
    return new Response(method === "HEAD" ? null : obj.body, {
      headers: {
        "content-type": REPORT_TYPES[ext] ?? "application/octet-stream",
        "content-length": String(obj.size),
        "content-disposition": `${show ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  }

  if (!["PUT", "PATCH", "DELETE"].includes(method))
    return text("Method not allowed", 405);
  if (!access.admin)
    return text("Only signed-in staff can change reports.", 403);
  if (!fromOwnPage(request)) return text("Forbidden", 403);
  if (rest.length !== 1 || !ID.test(id)) return text("Not found", 404);

  if (method === "PUT") {
    const title = titleOf(url.searchParams.get("title"));
    const date = url.searchParams.get("date");
    const fileName = (url.searchParams.get("file") ?? "").trim();
    if (
      !title ||
      !isDate(date) ||
      !fileName ||
      fileName.length > 200 ||
      /[\\/\p{Cc}]/u.test(fileName)
    )
      return text(
        "Give the report a title (up to 120 characters) and a date.",
        400,
      );
    if (!Object.hasOwn(REPORT_TYPES, extension(fileName)))
      return text(
        `${fileName} can't be added. Use one of: ${Object.keys(REPORT_TYPES).join(", ").toUpperCase()}.`,
        415,
      );
    const size = Number(request.headers.get("content-length"));
    if (!size || !request.body) return text("Length required", 411);
    if (size > MAX_REPORT_MB * 1024 * 1024)
      return text(`A report can be up to ${MAX_REPORT_MB} MB.`, 413);
    const [taken] = await db
      .select({ siteCode: t.siteCode, deletedAt: t.deletedAt })
      .from(t)
      .where(eq(t.id, id));
    // The same upload sent again after its answer was lost.
    if (taken)
      return taken.siteCode === site && !taken.deletedAt
        ? json({ ok: true })
        : text("Not found", 404);
    const [stats] = await db
      .select({ n: count() })
      .from(t)
      .where(and(eq(t.siteCode, site), isNull(t.deletedAt)));
    if ((stats?.n ?? 0) >= MAX_PER_SITE)
      return text(`A site holds at most ${MAX_PER_SITE} reports.`, 409);
    const stored = await env.files.put(key(site, id), request.body, {
      httpMetadata: { contentType: REPORT_TYPES[extension(fileName)] },
    });
    if (stored.size !== size) {
      await env.files.delete(key(site, id));
      return text("The file didn't arrive whole. Try again.", 400);
    }
    await db
      .insert(t)
      .values({
        id,
        siteCode: site,
        title,
        fileName,
        size,
        date,
        createdBy: access.by,
      })
      .onConflictDoNothing();
    return json({ ok: true }, 201);
  }

  if (method === "PATCH") {
    const body = (await readJson(request, 8 * 1024)) as
      | Record<string, unknown>
      | null
      | Response;
    if (body instanceof Response) return body;
    const change: { title?: string; date?: string } = {};
    if (body?.title !== undefined) {
      const title = titleOf(body.title);
      if (!title)
        return text("Give the report a title of up to 120 characters.", 400);
      change.title = title;
    }
    if (body?.date !== undefined) {
      if (!isDate(body.date)) return text("That isn't a date.", 400);
      change.date = body.date;
    }
    if (Object.keys(change).length === 0) return text("Nothing to change", 400);
    const [row] = await db.update(t).set(change).where(live).returning(columns);
    return row ? json(row) : text("Not found", 404);
  }

  await softDelete(env.DB, "report", site, id, access.by);
  return json({ ok: true });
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
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
