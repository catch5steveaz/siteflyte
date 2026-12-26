// Google Earth files (KML, KMZ) as overlays: their files, and who sees them.
import { beforeEach, describe, expect, it } from "vitest";
import { handleOverlays, parseNewMapFile } from "./overlays";
import { flightsHarness } from "./testFlights";

const OWN = { origin: "https://portal.test", "sec-fetch-site": "same-origin" };
const KMZ = "application/vnd.google-earth.kmz";
let h: Awaited<ReturnType<typeof flightsHarness>>;

function call(method: string, path: string, body?: unknown, type = "application/json", admin = true) {
  const raw = body instanceof Uint8Array;
  const request = new Request(`https://portal.test/data/demo/overlays/${path}`, {
    method,
    headers: { ...OWN, ...(body === undefined ? {} : { "content-type": type, ...(raw && { "content-length": String(body.byteLength) }) }) },
    body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
  });
  return handleOverlays(request, h.env, { code: "demo", admin, by: "pilot@example.com" }, path ? path.split("/") : []);
}
const bytes = (n: number) => new Uint8Array(n).fill(7);
const DRAWING = { bbox: [-103.8, 32.3, -103.7, 32.4], layers: [{ name: "Wells", color: "#ff0000", on: true, count: 3 }], notes: [] };

async function newFile() {
  const res = await call("POST", "", { kind: "kml", name: "Lease", drawing: DRAWING });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}
async function readyFile() {
  const id = await newFile();
  expect((await call("PUT", `${id}/linework`, bytes(40), "application/gzip")).status).toBe(200);
  expect((await call("PUT", `${id}/original`, bytes(80), KMZ)).status).toBe(200);
  expect((await call("POST", `${id}/ready`)).status).toBe(200);
  return id;
}
type Row = { id: string; kind: string; opacity: number; tiles: unknown; transform: unknown; drawing: unknown };
const list = async (admin: boolean) => ((await (await call("GET", "", undefined, "", admin)).json()) as { overlays: Row[] }).overlays;

beforeEach(async () => {
  h = await flightsHarness();
});

describe("a KML or KMZ overlay", () => {
  it("takes a folder list in longitude and latitude, and refuses anything else", () => {
    expect(parseNewMapFile({ kind: "kml", drawing: DRAWING })).toMatchObject({ kind: "kml", opacity: 100 });
    expect(parseNewMapFile({ kind: "kml", drawing: { ...DRAWING, bbox: [500000, 0, 500100, 10] } })).toBeNull();
    expect(parseNewMapFile({ kind: "kml", drawing: { ...DRAWING, layers: [] } })).toBeNull();
  });

  it("shows to everyone once ready, without being placed", async () => {
    const waiting = await newFile();
    expect(await list(false)).toEqual([]);
    expect((await call("GET", `${waiting}/linework`, undefined, "", false)).status).toBe(404);
    const id = await readyFile();
    const seen = await list(false);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id, kind: "kml", tiles: null, transform: { source: "lonlat" }, drawing: DRAWING });
    expect((await call("GET", `${id}/linework`, undefined, "", false)).status).toBe(200);
  });

  it("keeps the file as uploaded, for staff only", async () => {
    const id = await newFile();
    expect((await call("PUT", `${id}/original`, bytes(9), "application/pdf")).status).toBe(415);
    expect((await call("PUT", `${id}/tiles.bin`, bytes(9), "application/octet-stream")).status).toBe(404);
    const ready = await readyFile();
    const res = await call("GET", `${ready}/original`);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="plan-.*\.kmz"$/);
    expect((await call("GET", `${ready}/original`, undefined, "", false)).status).toBe(404);
  });

  it("is for staff only while set so, and can be switched either way", async () => {
    const id = await readyFile();
    expect((await call("PATCH", id, { checkNeeded: "no" })).status).toBe(400);
    expect((await call("PATCH", id, { checkNeeded: true })).status).toBe(200);
    expect(await list(false)).toEqual([]);
    expect(await list(true)).toHaveLength(1);
    expect((await call("GET", `${id}/linework`, undefined, "", false)).status).toBe(404);
    expect((await call("PATCH", id, { checkNeeded: false }, "application/json", false)).status).toBe(403);
    expect((await call("PATCH", id, { checkNeeded: false })).status).toBe(200);
    expect(await list(false)).toHaveLength(1);
    expect(parseNewMapFile({ kind: "kml", drawing: DRAWING, checkNeeded: true })).toMatchObject({ checkNeeded: true });
  });

  it("can be renamed and given a starting opacity, not moved, and only by staff", async () => {
    const id = await readyFile();
    expect((await call("PATCH", id, { opacity: 40, name: "Lease 2026" })).status).toBe(200);
    expect((await list(true))[0]).toMatchObject({ opacity: 40, name: "Lease 2026" });
    expect((await call("PATCH", id, { transform: null })).status).toBe(400);
    expect((await call("POST", "", { kind: "kml", drawing: DRAWING }, "application/json", false)).status).toBe(403);
    expect((await call("DELETE", id)).status).toBe(200);
    expect(await list(true)).toEqual([]);
  });
});
