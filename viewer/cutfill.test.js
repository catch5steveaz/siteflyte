import test from 'node:test';
import assert from 'node:assert/strict';
import { computeChange, changeSums } from './volume.js';
import { sharedRing, commonOffset, colorRange, hauling, summaryText } from './cutfill.js';

// A fake 100 × 100 DSM of 1 ft pixels, origin (0, 100), heights from z(column, row).
function dsmOf(z, { ox = 0, oy = 100, xyScale = 1, zScale = 1 } = {}) {
  const w = 100, h = 100;
  const img = { readRasters: async ({ window: [c0, r0, c1, r1] }) => {
    const out = new Float32Array((c1 - c0) * (r1 - r0));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) out[(r - r0) * (c1 - c0) + (c - c0)] = z(c, r);
    return [out];
  } };
  return { levels: [{ index: 0, img, rx: 1, ry: 1, width: w, height: h }], ox, oy, xyScale, zScale, nodata: -9999 };
}
const near = (x, y, tol = 1e-3) => assert.ok(Math.abs(x - y) <= tol * Math.max(1, Math.abs(y)), `${x} vs ${y}`);
const pit = (c, r) => c >= 10 && c < 40 && r >= 10 && r < 40; // 900 ft², dug 6 ft
const pile = (c, r) => c >= 60 && c < 70 && r >= 60 && r < 70; // 100 ft², 3 ft placed
const before = dsmOf(() => 100);
const run = async (after, ring) => {
  const r = await computeChange(before, after, ring ?? sharedRing(before, after), { hist: true });
  return { r, k: r.comparedAreaFt2 / r.comparedPixels };
};

test('whole site: a known pit and pile come out as cut, fill and net', async () => {
  const { r, k } = await run(dsmOf((c, rr) => 100 - (pit(c, rr) ? 6 : 0) + (pile(c, rr) ? 3 : 0)));
  const s = changeSums(r.hist, { ft2PerPixel: k });
  near(s.cutYd3, 5400 / 27); near(s.fillYd3, 300 / 27); near(s.netYd3, -5100 / 27); near(s.areaFt2, 10000);
  near(s.cutYd3, r.removedYd3); near(s.fillYd3, r.addedYd3); // the same numbers Compare gives
});

test('small changes are left out, larger ones are counted whole', async () => {
  const { r, k } = await run(dsmOf((c, rr) => 100 - (pit(c, rr) ? 6 : 0.125)));
  near(changeSums(r.hist, { ft2PerPixel: k }).cutYd3, (5400 + 9100 * 0.125) / 27);
  near(changeSums(r.hist, { minFt: 0.25, ft2PerPixel: k }).cutYd3, 200);
});

test('a survey that sits high is noticed and can be leveled out', async () => {
  const { r, k } = await run(dsmOf((c, rr) => 100.4 - (pit(c, rr) ? 6 : 0)));
  const o = commonOffset(r.hist);
  assert.equal(o.offsetFt, 0.4); near(o.share, 0.91);
  near(changeSums(r.hist, { minFt: 0.25, offsetFt: 0.4, ft2PerPixel: k }).cutYd3, 200);
});

test('level surveys show no offset, and an empty histogram is harmless', async () => {
  const { r } = await run(dsmOf((c, rr) => 100 - (pit(c, rr) ? 6 : 0)));
  near(commonOffset(r.hist).offsetFt, 0, 0.011);
  assert.deepEqual(commonOffset({ n: new Float64Array(40000), ft: new Float64Array(40000) }), { offsetFt: 0, share: 0 });
});

test('gaps in either surface are not counted', async () => {
  const { r, k } = await run(dsmOf((c, rr) => (c < 25 ? -9999 : 100 - (pit(c, rr) ? 6 : 0))));
  const s = changeSums(r.hist, { ft2PerPixel: k });
  near(s.cutYd3, 100); near(s.areaFt2, 7500);
});

test('meters become feet for area and height', async () => {
  const M = 1 / 0.3048, o = { xyScale: M, zScale: M };
  const a = dsmOf(() => 30, o), b = dsmOf((c, rr) => 30 - (pit(c, rr) ? 2 : 0), o);
  const r = await computeChange(a, b, sharedRing(a, b), { hist: true });
  near(changeSums(r.hist, { ft2PerPixel: r.comparedAreaFt2 / r.comparedPixels }).cutYd3, (1800 * M ** 3) / 27);
});

test('the shared ground is the overlap, or nothing', () => {
  const at = (ox) => dsmOf(() => 1, { ox });
  assert.deepEqual(sharedRing(at(0), at(40)), [[40, 0], [100, 0], [100, 100], [40, 100]]);
  assert.equal(sharedRing(at(0), at(200)), null);
});

test('the color range fits what moved', async () => {
  const { r } = await run(dsmOf((c, rr) => 100 - (pit(c, rr) ? 6 : 0)));
  assert.equal(colorRange(r.hist, { minFt: 0.25, offsetFt: 0 }), 10);
});

test('hauling: loose volume, whole trucks, tons in place', () => {
  assert.deepEqual(hauling(-1000, { swell: 25, truck: 20, tons: 1.5 }), { looseYd3: 1250, loads: 63, tons: 1500 });
  assert.deepEqual(hauling(-1000, { swell: null, truck: 0, tons: null }), { looseYd3: 1000, loads: null, tons: null });
});

test('the copied text says what was compared and corrected', () => {
  const t = summaryText({ siteName: 'Yard', area: 'Whole site', a: { date: '2026-11-01' }, b: { date: '2026-12-01' },
    sums: { cutYd3: 1200, fillYd3: 200, netYd3: -1000, areaFt2: 43560 }, minFt: 0.25, offsetFt: 0.4, haul: hauling(-1000, { swell: 25, truck: 20, tons: 1.5 }), caution: '' });
  assert.match(t, /2026-11-01 to 2026-12-01, 1.00 acres/);
  assert.match(t, /Net: 1,000 yd³ removed/);
  assert.match(t, /63 truckloads, 1,500 tons/);
  assert.match(t, /under 0.25 ft/);
});
