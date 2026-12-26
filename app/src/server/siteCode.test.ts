import { describe, expect, it } from "vitest";
import { siteCodeFor } from "./siteCode";

const SHAPE = /^[A-Z0-9]{4}$/;

describe("siteCodeFor", () => {
  it("starts from the name", () => {
    expect(siteCodeFor("WIPP Site", new Set())).toBe("WIPP");
    expect(siteCodeFor("Plant 4", new Set())).toBe("PLAN");
  });
  it("keeps the plant's number when the first choice is taken", () => {
    expect(siteCodeFor("Plant 6", new Set(["PLAN"]))).toBe("PLA6");
  });
  it("never hands out a taken one, and always has the shape addresses need", () => {
    const taken = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = siteCodeFor("Plant 6", taken);
      expect(code).toMatch(SHAPE);
      expect(taken.has(code)).toBe(false);
      taken.add(code);
    }
  });
  it("copes with short names and names with no plain letters", () => {
    for (const n of ["A1", "Ñ", "###", "鉱山"]) expect(siteCodeFor(n, new Set())).toMatch(SHAPE);
  });
});
