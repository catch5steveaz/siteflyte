import { describe, expect, it } from "vitest";
import { listProjects, shortDay, viewsText } from "./projects";

const all = [
  { name: "Plant 10", client: "GFT Ready Mix", place: "Mesa, AZ", latest: "2026-10-13" },
  { name: "Plant 4", client: "GFT Ready Mix", place: "Buckeye, AZ", latest: "2026-12-01" },
  { name: "WIPP Site", client: null, place: "Carlsbad, NM", latest: "2026-12-03" },
  { name: "New pit", client: "BM Materials", place: "", latest: null },
];
const names = (o: Partial<Parameters<typeof listProjects>[1]>) =>
  listProjects(all, { query: "", company: null, order: "latest", ...o }).map((p) => p.name);

describe("listProjects", () => {
  it("puts the newest flight first, and projects with none last", () => {
    expect(names({})).toEqual(["WIPP Site", "Plant 4", "Plant 10", "New pit"]);
  });
  it("orders names with their numbers", () => {
    expect(names({ order: "name" })).toEqual(["New pit", "Plant 4", "Plant 10", "WIPP Site"]);
  });
  it("finds by any of name, company and place", () => {
    expect(names({ query: "gft buckeye" })).toEqual(["Plant 4"]);
    expect(names({ query: "nm" })).toEqual(["WIPP Site"]);
  });
  it("filters by company, or by having none", () => {
    expect(names({ company: "GFT Ready Mix" })).toEqual(["Plant 4", "Plant 10"]);
    expect(names({ company: "" })).toEqual(["WIPP Site"]);
  });
  it("does not change the list it was given", () => {
    expect(all[0].name).toBe("Plant 10");
  });
});

it("writes dates the same everywhere", () => {
  expect(shortDay("2026-12-03")).toBe("Dec 3, 2026");
  expect(shortDay("soon")).toBe("soon");
});

it("says what the views are", () => {
  expect(viewsText(0, null)).toBe("Not opened from a share link yet");
  expect(viewsText(1, "2026-12-26")).toBe("Opened 1 time from share links, last on Dec 26, 2026");
  expect(viewsText(1204, "2026-12-26")).toContain("1,204 times");
});
