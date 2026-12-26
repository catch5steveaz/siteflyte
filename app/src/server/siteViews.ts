// How often clients open each site from a share link or a company's link: the number with the eye
// on the projects page.
//
// One visit counts once, however many pages and reloads it has: the visitor's browser carries a
// cookie that says "already counted" until half an hour after its last use of the site. Signed-in
// staff are never counted. Nothing about the visitor is kept, only a number per site and day.
//
// The visit is counted when the viewer asks for the site's data, not when the link itself is
// fetched, so the previews that mail and chat programs make of a link don't count.
import type { AppUser } from "./session";

const VISIT_S = 30 * 60;
const cookieName = (code: string) => `tfa_seen_${code.toLowerCase()}`;

const seen = (request: Request, code: string) =>
  (request.headers.get("cookie") ?? "")
    .split(";")
    .some((c) => c.trim().split("=")[0] === cookieName(code));

export async function addView(db: D1Database, code: string, now = new Date()) {
  await db
    .prepare(
      `INSERT INTO site_views (site_code, day, views) VALUES (?1, ?2, 1)
       ON CONFLICT (site_code, day) DO UPDATE SET views = views + 1`,
    )
    .bind(code.toUpperCase(), now.toISOString().slice(0, 10))
    .run();
}

/** Counts the visit `response` (to a share link's request for `rest`) starts, if it starts one. */
export function countView(
  request: Request,
  db: D1Database,
  code: string,
  rest: string[],
  user: AppUser | null,
  after: (work: Promise<unknown>) => void,
  response: Response,
): Response {
  if (user || request.method !== "GET" || rest.length !== 1 || rest[0] !== "site.json" || !response.ok)
    return response;
  if (!seen(request, code))
    after(addView(db, code).catch(() => console.warn("Could not count a site view")));
  const marked = new Response(response.body, response);
  marked.headers.append(
    "set-cookie",
    `${cookieName(code)}=1; Path=/; Max-Age=${VISIT_S}; HttpOnly; Secure; SameSite=Lax`,
  );
  return marked;
}

/** Views in all and the last day with one, by site code (uppercase). */
export async function viewsBySite(
  db: D1Database,
): Promise<Map<string, { views: number; last: string }>> {
  const rows = await db
    .prepare(`SELECT site_code AS code, sum(views) AS views, max(day) AS last FROM site_views GROUP BY site_code`)
    .all<{ code: string; views: number; last: string }>();
  return new Map(rows.results.map((r) => [r.code, { views: r.views, last: r.last }]));
}
