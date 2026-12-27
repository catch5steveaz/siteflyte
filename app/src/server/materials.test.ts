import { beforeEach, describe, expect, it } from "vitest";
import { removeCompany } from "./companies";
import { handleData, hashToken } from "./data";
import { EMPTY_LIST, parseMaterials, takeListAlong } from "./materials";
import { flightsHarness } from "./testFlights";

const STAFF = { id: "1", email: "pilot@example.com", role: "staff" as const };
const GFT = "abcdefghijklmnopqrstuvwxyzABCDEF", BM = "BBCDEFGHIJKLMNOPQRSTUVWXYZabcdef", EDIT = "EEEEEFGHIJKLMNOPQRSTUVWXYZabcdef", PUBLIC = "PPPPPFGHIJKLMNOPQRSTUVWXYZabcdef";
const GRAVEL = "11111111-1111-4111-8111-111111111111", SAND = "22222222-2222-4222-8222-222222222222";
const gravel = { id: GRAVEL, name: "Gravel", color: "#66ff33", density: 1.4, value: 12.5 };
const list = (items: unknown[], rev = 0) => ({ rev, currency: "$", undefinedColor: "#ffffff", showFill: true, items });
let h: Awaited<ReturnType<typeof flightsHarness>>;
const sql = (q: string, ...a: (string | number | null)[]) => h.db.prepare(q).bind(...a).run();
const send = (path: string, method = "GET", body?: unknown, user: typeof STAFF | null = null) =>
  handleData(
    new Request(`https://portal.test${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" } }),
    }),
    h.env as never, user, (w) => void w,
  ) as Promise<Response>;
type List = { rev?: number; company?: string | null; items: { name: string; value: number | null; density: number | null }[] };
const materials = async (path: string, user: typeof STAFF | null = null) =>
  ((await (await send(`${path}/markups`, "GET", undefined, user)).json()) as { materials: List }).materials;
const save = (code: string, body: unknown) => send(`/data/${code}/markups/materials`, "PUT", body, STAFF);

beforeEach(async () => {
  h = await flightsHarness();
  await sql(`INSERT INTO companies (id, name, created_by) VALUES ('gft', 'GFT Ready Mix', 'x'), ('bm', 'BM Materials', 'x')`);
  await sql(`INSERT INTO sites (code, name, company_id, created_by) VALUES
    ('GFT4', 'Plant 4', 'gft', 'x'), ('GFT3', 'Plant 3', 'gft', 'x'), ('BMPP', 'Paducah Pit', 'bm', 'x'), ('SOLO', 'Solo', NULL, 'x')`);
  await sql(`INSERT INTO company_links (id, company_id, token_hash, label, mode, created_by) VALUES ('l1', 'gft', ?, 'A', 'view', 'x'), ('l2', 'bm', ?, 'B', 'view', 'x')`, await hashToken(GFT), await hashToken(BM));
  await sql(`INSERT INTO share_links (id, site_code, token_hash, label, mode, created_by) VALUES ('s1', 'GFT4', ?, 'Super', 'edit', 'x'), ('s2', 'GFT4', ?, 'All', 'public', 'x')`, await hashToken(EDIT), await hashToken(PUBLIC));
});

describe("materials", () => {
  it("are one list per company, on all its sites and no others", async () => {
    expect(await materials("/data/gft4", STAFF)).toEqual({ ...EMPTY_LIST, rev: 0, company: "GFT Ready Mix" });
    expect((await save("gft4", list([gravel]))).status).toBe(200);
    expect((await save("bmpp", list([{ ...gravel, value: 99, name: "Base" }]))).status).toBe(200);
    expect((await materials("/data/gft3", STAFF)).items[0]).toMatchObject({ name: "Gravel", value: 12.5 });
    expect((await materials("/data/bmpp", STAFF)).items[0]).toMatchObject({ name: "Base", value: 99 });
    expect((await materials("/data/solo", STAFF)).items).toEqual([]);
    expect((await materials(`/c/${GFT}/gft3/data`)).items.map((m) => m.name)).toEqual(["Gravel"]);
    expect((await materials(`/c/${BM}/bmpp/data`)).items.map((m) => m.name)).toEqual(["Base"]);
    expect((await send(`/c/${GFT}/bmpp/data/markups`)).status).toBe(404);
  });

  it("hide dollar values from share links until the site's switch is on", async () => {
    await save("gft4", list([gravel]));
    for (const p of [`/c/${GFT}/gft4/data`, `/s/${EDIT}/data`]) {
      const m = await materials(p);
      expect(m.items[0]).toMatchObject({ density: 1.4, value: null });
      expect(JSON.stringify(m)).not.toMatch(/12\.5|GFT Ready|rev/);
    }
    await sql(`UPDATE sites SET client_stock_values = 1 WHERE code = 'GFT4'`);
    expect((await materials(`/c/${GFT}/gft4/data`)).items[0].value).toBe(12.5);
    expect((await materials(`/c/${GFT}/gft3/data`)).items[0].value).toBeNull();
    expect((await send(`/s/${PUBLIC}/data/markups`)).status).toBe(404);
  });

  it("are changed by staff only, and not over someone else's change", async () => {
    expect((await send(`/s/${EDIT}/data/markups/materials`, "PUT", list([gravel]))).status).toBe(403);
    expect((await save("gft4", list([gravel]))).status).toBe(200);
    expect((await save("gft3", list([]))).status).toBe(409);
    expect((await save("gft3", list([], 1))).status).toBe(200);
    expect((await materials("/data/gft4", STAFF))).toMatchObject({ rev: 2, items: [] });
  });

  it("label a volume, by anyone who may change it", async () => {
    const ring = [[-104, 32], [-103.99, 32], [-103.99, 32.01], [-104, 32]];
    const made = await send(`/s/${EDIT}/data/markups`, "POST", { kind: "Volume", label: "Volume · 5 yd³ cut", detail: "", geometry: { type: "Polygon", coordinates: [ring] } });
    const { id, material } = (await made.json()) as { id: string; material: string };
    expect(material).toBe("");
    const patch = (m: unknown) => send(`/s/${EDIT}/data/markups/${id}`, "PATCH", { material: m });
    expect(((await (await patch(SAND)).json()) as { material: string }).material).toBe(SAND);
    expect((await patch("Sand")).status).toBe(400);
    expect((await patch("")).status).toBe(200);
  });

  it("keep the flat elevation a volume is measured from, with the volume it gives", async () => {
    const geometry = { type: "Polygon", coordinates: [[[-104, 32], [-103.99, 32], [-103.99, 32.01], [-104, 32]]] };
    const shape = { geometry, label: "Volume · 9 yd³ cut", detail: "" };
    const { id, baseFt } = (await (await send(`/s/${EDIT}/data/markups`, "POST", { kind: "Volume", ...shape })).json()) as { id: string; baseFt: null };
    expect(baseFt).toBeNull();
    const patch = async (b: unknown) => { const r = await send(`/s/${EDIT}/data/markups/${id}`, "PATCH", b); return r.ok ? ((await r.json()) as { baseFt: number | null }).baseFt : r.status; };
    expect(await patch({ ...shape, baseFt: 1023.53 })).toBe(1023.53);
    expect(await patch({ name: "Bin 1" })).toBe(1023.53);
    expect(await patch({ baseFt: 1000 })).toBe(400);
    expect(await patch({ ...shape, baseFt: "1000" })).toBe(400);
    expect(await patch({ ...shape, baseFt: null })).toBeNull();
  });

  it("go into a company with the site, but never from one company to another", async () => {
    await save("solo", list([gravel]));
    await save("bmpp", list([{ ...gravel, name: "Base" }]));
    await takeListAlong(h.db, "SOLO", "bm");
    expect((await materials("/data/bmpp", STAFF)).items[0].name).toBe("Base");
    await takeListAlong(h.db, "SOLO", "gft");
    expect((await materials("/data/gft4", STAFF)).items[0].name).toBe("Gravel");
    await sql(`UPDATE sites SET company_id = 'gft' WHERE code = 'BMPP'`);
    expect((await materials("/data/bmpp", STAFF)).items[0].name).toBe("Gravel");
    expect(await removeCompany(h.db, "bm")).toBe(true);
    const left = await h.db.prepare(`SELECT owner FROM material_lists ORDER BY owner`).all<{ owner: string }>();
    expect(left.results.map((r) => r.owner)).toEqual(["c:gft", "s:SOLO"]);
  });
});

describe("parseMaterials", () => {
  it("keeps what a price is for, per ton unless it says otherwise", () => {
    const items = [gravel, { ...gravel, id: SAND, name: "Sand", density: null, value: 15.5, per: "yd" }];
    expect(parseMaterials(list(items))?.items.map((m) => [m.density, m.value, m.per])).toEqual([[1.4, 12.5, "ton"], [null, 15.5, "yd"]]);
  });

  it("refuses what the panel would never send", () => {
    expect(parseMaterials(list([gravel, { ...gravel, id: SAND, name: "Sand", density: null, value: null }]))?.items).toHaveLength(2);
    for (const bad of [{ name: "" }, { color: "red" }, { density: -1 }, { value: "5" }, { id: "x" }, { density: Number.NaN }, { per: "load" }])
      expect(parseMaterials(list([{ ...gravel, ...bad }]))).toBeNull();
    expect(parseMaterials(list([gravel, { ...gravel, id: SAND, name: "GRAVEL" }]))).toBeNull();
    expect(parseMaterials({ ...list([]), currency: "" })).toBeNull();
    expect(parseMaterials(null)).toBeNull();
  });
});
