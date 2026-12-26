import { beforeEach, describe, expect, it } from "vitest";
import { handleData } from "./data";
import { handleIssues, parseIssue } from "./issues";
import { listDeletedItems, purgeDeletedItems, restoreItem } from "./itemTrash";
import type { MarkupAccess } from "./markups";
import { flightsHarness } from "./testFlights";

const STAFF: MarkupAccess = { code: "demo", canEdit: true, by: "Top Flight Aerial", owner: "u:1", manage: true };
const EDIT: MarkupAccess = { code: "demo", canEdit: true, by: "gc@example.com", owner: "s:a", manage: false };
const VIEW: MarkupAccess = { code: "demo", canEdit: false, by: "Subs", owner: "s:b", manage: false };
const PHOTO = "11111111-1111-4111-8111-111111111111";
const BOX = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

let h: Awaited<ReturnType<typeof flightsHarness>>;
const call = (method: string, path: string, body?: unknown, access = STAFF, headers = { "sec-fetch-site": "same-origin" }) =>
  handleIssues(
    new Request(`https://portal.test/data/demo/issues/${path}`, {
      method,
      headers: { ...headers, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    h.env,
    access,
    path ? path.split("/") : [],
  );
const add = async (over = {}, access = STAFF) => {
  const res = await call("POST", "", { photoId: PHOTO, ...BOX, severity: 5, description: "Loose bolt", ...over }, access);
  return { status: res.status, body: res.status === 201 ? ((await res.json()) as Record<string, unknown>) : null };
};
const list = async (access = STAFF) =>
  (await (await call("GET", "", undefined, access)).json()) as { canEdit: boolean; issues: Record<string, unknown>[] };

beforeEach(async () => {
  h = await flightsHarness();
  await h.db
    .prepare(
      `INSERT INTO panoramas (id, site_code, kind, flight_dir, lat, lon, width, height, ready, created_by)
       VALUES (?, 'DEMO', 'photo', '20260730', 32, -103, 4000, 3000, 1, 'x')`,
    )
    .bind(PHOTO)
    .run();
});

describe("photo issues", () => {
  it("saves, numbers, changes and lists them", async () => {
    const a = await add();
    const b = await add({ severity: 2 });
    expect([a.status, b.status, a.body?.n, b.body?.n]).toEqual([201, 201, 1, 2]);
    const res = await call("PATCH", String(a.body?.id), { severity: 3, description: " Fixed soon ", ...BOX, x: 0.5 });
    expect(await res.json()).toMatchObject({ severity: 3, description: "Fixed soon", x: 0.5, w: 0.3, mine: true });
    expect((await list()).issues.map((i) => i.severity)).toEqual([3, 2]);
    expect((await list()).issues[0]).not.toHaveProperty("owner");
  });

  it("refuses bad input, other sites' photos and other pages", async () => {
    for (const bad of [{ severity: 0 }, { severity: 6 }, { severity: 2.5 }, { x: 0.9 }, { w: 0 }, { x: "0" }, { photoId: "x" }])
      expect((await add(bad)).status).toBe(400);
    expect((await add({ photoId: PHOTO.replace("1111", "2222") })).status).toBe(404);
    expect((await call("POST", "", {}, { ...STAFF, code: "othr" })).status).toBe(400);
    expect((await add({}, { ...STAFF, code: "othr" })).status).toBe(404);
    expect((await call("POST", "", { photoId: PHOTO }, STAFF, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });

  it("lets a link that may mark up change only its own, and a view link nothing", async () => {
    const staff = await add();
    const theirs = await add({}, EDIT);
    expect(theirs.body?.by).toBe("Client");
    expect((await call("PATCH", String(staff.body?.id), { severity: 1 }, EDIT)).status).toBe(403);
    expect((await call("DELETE", String(staff.body?.id), undefined, EDIT)).status).toBe(403);
    expect((await call("PATCH", String(theirs.body?.id), { severity: 1 }, EDIT)).status).toBe(200);
    expect((await add({}, VIEW)).status).toBe(403);
    const seen = await list(VIEW);
    expect([seen.canEdit, seen.issues.length, seen.issues.some((i) => i.mine)]).toEqual([false, 2, false]);
  });

  it("can be restored for 30 days, keeps its number, and then goes for good", async () => {
    const a = await add();
    await call("DELETE", String(a.body?.id));
    expect((await list()).issues).toEqual([]);
    expect((await listDeletedItems(h.db, "demo"))[0]).toMatchObject({ source: "issue", what: "Issue 1 (severity 5)", name: "Loose bolt" });
    expect((await add()).body?.n).toBe(2);
    await restoreItem(h.db, "issue", "demo", String(a.body?.id));
    expect((await list()).issues.map((i) => i.n)).toEqual([1, 2]);
    await call("DELETE", String(a.body?.id));
    await purgeDeletedItems(h.env, new Date(Date.now() + 31 * 86_400_000), 25);
    expect((await h.db.prepare(`SELECT n FROM photo_issues`).all()).results).toEqual([{ n: 2 }]);
  });

  it("are hidden with a deleted photo and removed once it is gone", async () => {
    await add();
    await h.db.prepare(`UPDATE panoramas SET deleted_at = '2026-12-01 00:00:00'`).run();
    expect((await list()).issues).toEqual([]);
    await h.db.prepare(`DELETE FROM panoramas`).run();
    await purgeDeletedItems(h.env, new Date(), 25);
    expect((await h.db.prepare(`SELECT n FROM photo_issues`).all()).results).toEqual([]);
  });

  it("are not reachable signed out", async () => {
    const res = await handleData(new Request("https://portal.test/data/demo/issues"), h.env as never, null, () => {});
    expect(res?.status).toBe(404);
  });

  it("parses a partial change", () => {
    expect(parseIssue({ severity: 4 })).toEqual({ severity: 4 });
    expect(parseIssue({ x: 0.1 })).toBeNull();
    expect(parseIssue({})).toEqual({});
  });
});
