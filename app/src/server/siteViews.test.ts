import { beforeEach, describe, expect, it } from "vitest";
import { handleData, hashToken } from "./data";
import { viewsBySite } from "./siteViews";
import { flightsHarness } from "./testFlights";

const SITE = "abcdefghijklmnopqrstuvwxyzABCDEF";
const COMPANY = "ABCDEFghijklmnopqrstuvwxyzabcdef";
const STAFF = { id: "1", email: "pilot@example.com", role: "staff" as const };
let h: Awaited<ReturnType<typeof flightsHarness>>;
let work: Promise<unknown>[];

async function get(path: string, { cookie, user = null, method = "GET" }: { cookie?: string; user?: typeof STAFF | null; method?: string } = {}) {
  const res = (await handleData(
    new Request(`https://portal.test${path}`, { method, headers: cookie ? { cookie } : {} }),
    h.env as never,
    user,
    (w) => void work.push(w),
  )) as Response;
  await Promise.all(work);
  return res;
}
const views = async (code: string) => (await viewsBySite(h.db as never)).get(code)?.views ?? 0;
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];

beforeEach(async () => {
  h = await flightsHarness();
  work = [];
  const sql = (q: string, ...a: string[]) => h.db.prepare(q).bind(...a).run();
  await sql(`INSERT INTO companies (id, name, created_by) VALUES ('gft', 'GFT Ready Mix', 'x')`);
  await sql(`INSERT INTO sites (code, name, company_id, created_by) VALUES ('GFT4', 'Plant 4', 'gft', 'x'), ('GFT3', 'Plant 3', 'gft', 'x')`);
  await sql(`INSERT INTO share_links (id, site_code, token_hash, label, created_by) VALUES ('s1', 'GFT4', ?, 'Crew', 'x')`, await hashToken(SITE));
  await sql(`INSERT INTO company_links (id, company_id, token_hash, label, mode, created_by) VALUES ('l1', 'gft', ?, 'Managers', 'public', 'x')`, await hashToken(COMPANY));
});

describe("site views", () => {
  it("counts visits from a site's link and its company's link together", async () => {
    await get(`/s/${SITE}/data/site.json`);
    await get(`/c/${COMPANY}/gft4/data/site.json`);
    expect([await views("GFT4"), await views("GFT3")]).toEqual([2, 0]);
  });

  it("counts one visit once, whatever it opens, and each site by itself", async () => {
    const first = await get(`/c/${COMPANY}/gft4/data/site.json`);
    const cookie = cookieOf(first);
    expect(first.headers.get("set-cookie")).toMatch(/Max-Age=1800; HttpOnly; Secure; SameSite=Lax/);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    // Every use keeps the visit going.
    expect(cookieOf(await get(`/c/${COMPANY}/gft4/data/site.json`, { cookie }))).toBe(cookie);
    await get(`/c/${COMPANY}/gft3/data/site.json`, { cookie });
    expect([await views("GFT4"), await views("GFT3")]).toEqual([1, 1]);
  });

  it("does not count staff, link previews, other files or dead links", async () => {
    await get(`/s/${SITE}/data/site.json`, { user: STAFF });
    await get(`/data/gft4/site.json`, { user: STAFF });
    await get(`/s/${SITE}`);
    await get(`/c/${COMPANY}`);
    await get(`/c/${COMPANY}/company.json`);
    await get(`/s/${SITE}/data/markups`);
    await get(`/s/${SITE}/data/site.json`, { method: "HEAD" });
    await h.db.prepare(`UPDATE share_links SET enabled = 0`).run();
    expect((await get(`/s/${SITE}/data/site.json`)).status).toBe(404);
    expect(await views("GFT4")).toBe(0);
  });
});
