import { beforeEach, describe, expect, it } from "vitest";
import { findCompanyLink, inCompany, removeCompany } from "./companies";
import { handleData, hashToken } from "./data";
import { listDeletedItems, purgeItem, restoreItem } from "./itemTrash";
import { parseMarkup } from "./markups";
import { handleReports } from "./reports";
import { setSiteClosed } from "./siteClosed";
import { removeBlockers } from "./siteRemove";
import { flightsHarness } from "./testFlights";

const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEF";
const REPORT = "11111111-1111-4111-8111-111111111111";
const STAFF = { id: "1", email: "pilot@example.com", role: "staff" as const };
let h: Awaited<ReturnType<typeof flightsHarness>>;
const sql = (q: string, ...a: (string | number | null)[]) => h.db.prepare(q).bind(...a).run();
const get = (path: string, init: RequestInit = {}, user: typeof STAFF | null = null) =>
  handleData(new Request(`https://portal.test${path}`, init), h.env as never, user, (w) => void w) as Promise<Response>;
const put = (path: string, body: string, user: typeof STAFF | null = STAFF) =>
  get(path, { method: "PUT", body, headers: { "content-length": String(body.length), "sec-fetch-site": "same-origin" } }, user);
const link = async (mode: string) => sql(`UPDATE company_links SET mode = ?`, mode);
const file = (code: string) => `/data/${code}/reports/${REPORT}?title=October%20stockpiles&date=2026-10-13&file=Plant%204.pdf`;

beforeEach(async () => {
  h = await flightsHarness();
  await sql(`INSERT INTO companies (id, name, created_by) VALUES ('gft', 'GFT Ready Mix', 'x'), ('bm', 'BM Materials', 'x')`);
  await sql(`INSERT INTO sites (code, name, place, company_id, created_by) VALUES
    ('GFT4', 'Plant 4', 'Buckeye, AZ', 'gft', 'x'), ('GFT3', 'Plant 3', 'Surprise, AZ', 'gft', 'x'), ('BMPP', 'Paducah Pit', '', 'bm', 'x')`);
  await sql(
    `INSERT INTO company_links (id, company_id, token_hash, label, mode, created_by) VALUES ('l1', 'gft', ?, 'Managers', 'view', 'x')`,
    await hashToken(TOKEN),
  );
});

describe("a company link", () => {
  it("lists the company's sites and nobody else's", async () => {
    const res = await get(`/c/${TOKEN}/company.json`);
    const body = (await res.json()) as { name: string; sites: { code: string; place: string }[] };
    expect([body.name, body.sites.map((s) => `${s.code} ${s.place}`)]).toEqual(["GFT Ready Mix", ["gft3 Surprise, AZ", "gft4 Buckeye, AZ"]]);
    expect(JSON.stringify(body)).not.toMatch(/Paducah|BMPP|created/i);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("opens its own sites and refuses every other one, on every route", async () => {
    expect((await get(`/c/${TOKEN}`)).headers.get("location")).toContain(`/viewer/sites?data=`);
    expect((await get(`/c/${TOKEN}/gft4`)).headers.get("location")).toContain("/viewer/map?data=");
    expect((await get(`/c/${TOKEN}/gft4/data/site.json`)).status).toBe(200);
    for (const code of ["bmpp", "BMPP", "demo", "none", "../data"])
      for (const rest of ["", "/data/site.json", "/data/markups", "/data/issues", "/data/reports", "/data/panoramas", "/data/overlays", "/data/logo"])
        expect((await get(`/c/${TOKEN}/${code}${rest}`)).status).toBe(404);
  });

  it("shows cut / fill only on the sites where it is switched on; staff always have it", async () => {
    const cutFill = async (path: string, user: typeof STAFF | null = null) =>
      ((await (await get(path, {}, user)).json()) as { cutFill: boolean }).cutFill;
    await sql(`INSERT INTO share_links (id, site_code, token_hash, label, mode, created_by) VALUES ('s1', 'GFT4', ?, 'Super', 'edit', 'x')`, await hashToken("S".repeat(32)));
    const links = [`/c/${TOKEN}/gft4/data/site.json`, `/s/${"S".repeat(32)}/data/site.json`];
    for (const l of links) expect(await cutFill(l)).toBe(false);
    expect(await cutFill("/data/gft4/site.json", STAFF)).toBe(true);
    await sql(`UPDATE sites SET client_cut_fill = 1 WHERE code = 'GFT4'`);
    for (const l of links) expect(await cutFill(l)).toBe(true);
    expect(await cutFill(`/c/${TOKEN}/gft3/data/site.json`)).toBe(false);
  });

  it("shows volumes between two dates until they are switched off; staff always have them", async () => {
    const volumes = async (path: string, user: typeof STAFF | null = null) =>
      ((await (await get(path, {}, user)).json()) as { compareVolumes: boolean }).compareVolumes;
    expect(await volumes(`/c/${TOKEN}/gft4/data/site.json`)).toBe(true);
    await sql(`UPDATE sites SET client_compare_volumes = 0 WHERE code = 'GFT4'`);
    expect(await volumes(`/c/${TOKEN}/gft4/data/site.json`)).toBe(false);
    expect(await volumes(`/c/${TOKEN}/gft3/data/site.json`)).toBe(true);
    expect(await volumes("/data/gft4/site.json", STAFF)).toBe(true);
  });

  it("never manages anything", async () => {
    expect(((await (await get(`/c/${TOKEN}/gft4/data/site.json`)).json()) as { manage: boolean }).manage).toBe(false);
    expect((await put(file("gft4").replace("/data/gft4", `/c/${TOKEN}/gft4/data`), "x", null)).status).toBe(403);
    const post = { method: "POST", body: "{}", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" } };
    for (const part of ["markups", "issues", "panoramas", "overlays"]) expect((await get(`/c/${TOKEN}/gft4/data/${part}`, post)).status).toBe(403);
    expect((await get(`/c/${TOKEN}/company.json`, { method: "POST" })).status).toBe(405);
  });

  it("stops when it is off, has run out, or the site is moved out", async () => {
    await sql(`UPDATE sites SET company_id = 'bm' WHERE code = 'GFT4'`);
    expect((await get(`/c/${TOKEN}/gft4/data/site.json`)).status).toBe(404);
    expect(await inCompany(h.db, "gft", "gft3")).toBe(true);
    await sql(`UPDATE company_links SET expires_at = '2020-01-01T00:00:00.000Z'`);
    expect((await get(`/c/${TOKEN}/company.json`)).status).toBe(404);
    await sql(`UPDATE company_links SET expires_at = NULL, enabled = 0`);
    expect((await get(`/c/${TOKEN}/gft3/data/site.json`)).status).toBe(404);
    expect(await findCompanyLink(h.db, "nope", () => {})).toBeNull();
    expect((await get(`/c/short/company.json`)).status).toBe(404);
  });

  it("leaves reports out when it is public", async () => {
    expect((await put(file("gft4"), "%PDF-1.7")).status).toBe(201);
    type Page = { sites: { reports: unknown[] }[] };
    const count = async () => ((await (await get(`/c/${TOKEN}/company.json`)).json()) as Page).sites.flatMap((s) => s.reports).length;
    expect(await count()).toBe(1);
    expect((await get(`/c/${TOKEN}/gft4/data/reports/${REPORT}/x.pdf`)).status).toBe(200);
    expect((await get(`/c/${TOKEN}/gft3/data/reports/${REPORT}/x.pdf`)).status).toBe(404);
    await link("public");
    expect(await count()).toBe(0);
    expect((await get(`/c/${TOKEN}/gft4/data/reports`)).status).toBe(404);
    expect((await get(`/c/${TOKEN}/gft4/data/reports/${REPORT}/x.pdf`)).status).toBe(404);
    expect(((await (await get(`/c/${TOKEN}/gft4/data/site.json`)).json()) as { reports: boolean }).reports).toBe(false);
  });
});

describe("removing a company", () => {
  it("waits until it has no sites, and takes its links along", async () => {
    expect(await removeCompany(h.db, "gft")).toBe(false);
    expect((await get(`/c/${TOKEN}/company.json`)).status).toBe(200);
    await sql(`UPDATE sites SET company_id = NULL WHERE company_id = 'gft'`);
    expect(await removeCompany(h.db, "gft")).toBe(true);
    expect((await get(`/c/${TOKEN}/company.json`)).status).toBe(404);
  });
});

describe("reports", () => {
  const read = (path = `${REPORT}/Plant.pdf`) => get(`/data/gft4/reports/${path}`, {}, STAFF);
  it("stores a file once, shows a PDF and saves it on request", async () => {
    expect((await put(file("gft4"), "%PDF-1.7")).status).toBe(201);
    expect((await put(file("gft4"), "%PDF-1.7")).status).toBe(200);
    const { reports } = (await (await get("/data/gft4/reports", {}, STAFF)).json()) as { reports: unknown[] };
    expect(reports).toEqual([{ id: REPORT, title: "October stockpiles", fileName: "Plant 4.pdf", size: 8, date: "2026-10-13" }]);
    const res = await read();
    expect([await res.text(), res.headers.get("content-type"), res.headers.get("content-disposition")]).toEqual([
      "%PDF-1.7", "application/pdf", "inline; filename*=UTF-8''Plant%204.pdf",
    ]);
    expect((await read(`${REPORT}/Plant.pdf?download=1`)).headers.get("content-disposition")).toMatch(/^attachment/);
    expect((await get(`/data/bmpp/reports/${REPORT}/x`, {}, STAFF)).status).toBe(404);
  });

  it("refuses pages, bad dates, other pages' requests and closed sites", async () => {
    const f = file("gft4");
    for (const name of ["x.html", "x.svg", "x.js", "x", "a%2Fb.pdf"]) expect((await put(f.replace("Plant%204.pdf", name), "x")).status).toBeGreaterThanOrEqual(400);
    for (const bad of ["2026-02-30", "13/10/2026", ""]) expect((await put(f.replace("2026-10-13", bad), "x")).status).toBe(400);
    expect((await get(f, { method: "PUT", body: "x", headers: { "content-length": "1", "sec-fetch-site": "cross-site" } }, STAFF)).status).toBe(403);
    expect((await put(f, "x", null)).status).toBe(404);
    await setSiteClosed(h.db, "gft4", true);
    expect((await put(f, "x")).status).toBe(409);
  });

  it("renames, deletes, restores and goes for good with its file; a site with one can't be removed", async () => {
    await put(file("gft4"), "%PDF-1.7");
    const act = (method: string, body?: unknown) =>
      handleReports(
        new Request("https://portal.test/data/gft4/reports/x", { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: body ? JSON.stringify(body) : undefined }),
        h.env, { code: "gft4", admin: true, by: "p" }, [REPORT],
      );
    expect(await (await act("PATCH", { title: " Oct ", date: "2026-10-14" })).json()).toMatchObject({ title: "Oct", date: "2026-10-14" });
    expect(await removeBlockers(h.env, "gft4")).toEqual(["1 report"]);
    await act("DELETE");
    expect((await read()).status).toBe(404);
    expect((await listDeletedItems(h.db, "gft4"))[0]).toMatchObject({ source: "report", what: "Report", name: "Oct" });
    await restoreItem(h.db, "report", "gft4", REPORT);
    expect((await read()).status).toBe(200);
    await act("DELETE");
    expect(await purgeItem(h.env, "report", "gft4", REPORT)).toBe(1);
    expect(h.r2.keys("sites/gft4/")).toEqual([]);
  });
});

describe("markers and lines", () => {
  it("are kept with the right shape only", () => {
    const point = { type: "Point", coordinates: [-103.7, 32.1] };
    const line = { type: "LineString", coordinates: [[-103.7, 32.1], [-103.6, 32.1]] };
    expect(parseMarkup({ kind: "Marker", label: "Marker", detail: "", geometry: point })?.geometry).toEqual(point);
    expect(parseMarkup({ kind: "Line", label: "9 ft", detail: "", geometry: line })?.geometry).toEqual(line);
    for (const [kind, geometry] of [["Marker", line], ["Line", point], ["Area", point], ["Distance", point], ["Marker", { type: "Point", coordinates: ["a", 1] }], ["Marker", { type: "Point", coordinates: [500, 1] }]] as const)
      expect(parseMarkup({ kind, label: "x", detail: "", geometry })).toBeNull();
  });
});
