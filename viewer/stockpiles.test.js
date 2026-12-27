import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LIST, stockColor, stockLabel, labelYd3, reportYd3, sameOutline, floorOf, byYard, worth, money, stockText, totals, materialOf } from './stockpiles.js';
import { volumeMarkupLabel } from './measurerun.js';
import { mapLabel, listLabel } from './marks.js';
import { frameOf, scaleBar, toMercator } from './orthopicture.js';

const gravel = { id: 'g', name: 'Gravel', color: '#66ff33', density: 1.4, value: 10 };
const sludge = { id: 's', name: 'Sludge', color: '#ff0000', density: null, value: null };
const base = { id: 'b', name: 'Base $& 1', color: '#0000ff', density: 1.5, value: null };
const list = { ...DEFAULT_LIST, undefinedColor: '#ffffff', items: [gravel, sludge, base] };
const label = volumeMarkupLabel({ cutYd3: 1234.56 });

test('a material sets the color and takes the word Volume in the label', () => {
  const m = { n: 3, kind: 'Volume', name: 'Pile A', material: 'g', color: '#123456', label, saved: true };
  assert.equal(stockColor(list, m), '#66ff33');
  assert.equal(mapLabel({ ...m, label: stockLabel(list, m) }), '3  Pile A · Gravel · 1,234.6 yd³ cut');
  assert.equal(listLabel({ ...m, name: '', label: stockLabel(list, m) }), '3  Volume: Gravel · 1,234.6 yd³ cut');
  assert.match(stockLabel(list, { ...m, material: 'b' }), /^Base \$& 1 · /);
});

test('without one: its own color, then the undefined color; other kinds are left alone', () => {
  const m = { kind: 'Volume', material: 'gone', color: '', label, saved: true };
  assert.equal(materialOf(list, 'gone'), null);
  assert.equal(stockColor(list, m), '#ffffff');
  assert.equal(stockColor(list, { ...m, color: '#123456' }), '#123456');
  assert.equal(stockColor(list, { ...m, saved: false }), '');
  assert.equal(stockColor(list, { kind: 'Area', material: 'g', color: '', saved: true }), '');
  assert.equal(stockLabel(list, m), label);
});

test('the report shows the map\'s number on the flight it was saved on', () => {
  const m = { label, detail: 'Volume · 2026-12-04 — Triangulated (Delaunay, 10 triangles)\nCut: …' };
  assert.deepEqual(reportYd3(m, '2026-12-04', 1229.9), { yd3: 1234.6 });
  assert.deepEqual(reportYd3(m, '2026-12-04', 900), { yd3: 900, changed: 1234.6 });
  assert.deepEqual(reportYd3(m, '2026-11-02', 1229.9), { yd3: 1229.9 });
  assert.deepEqual(reportYd3(m, null, 1229.9), { yd3: 1229.9 });
});

test('the same outline twice is caught, neighbours are not', () => {
  const box = (n, x, w) => ({ n, geometry: { coordinates: [[[x, 32], [x + w, 32], [x + w, 32.0002], [x, 32.0002], [x, 32]]] } });
  const pairs = sameOutline([box(1, -104, 0.0002), box(2, -103.9997, 0.0002), box(3, -104.000002, 0.000201)]);
  assert.deepEqual(pairs.map((p) => p.map((v) => v.n)), [[1, 3]]);
});

test('the floor of a bin: corners on its walls are left out', () => {
  assert.equal(floorOf([1030, 1029.5, 1023.4, 1023.6, NaN]), 1023.5);
  assert.ok(Number.isNaN(floorOf([])));
});

test('a price per yd³ needs no density', () => {
  const caliche = { id: 'c', name: 'Caliche', color: '#ffffff', density: null, value: 15.5, per: 'yd' };
  assert.deepEqual(worth(22562.93, caliche), { tons: null, value: 349725.42 });
  assert.deepEqual(worth(100, { ...caliche, density: 1.5 }), { tons: 150, value: 1550 });
  assert.equal(byYard(gravel), false); // saved before there was a choice
  const l = { ...list, items: [caliche] };
  assert.equal(stockText(l, { material: 'c', label: 'Volume · 100.0 yd³ cut' }), 'Worth $1,550.00 at $15.50 per yd³');
  const t = totals([{ yd3: 100, material: caliche }, { yd3: 10, material: null }]);
  assert.deepEqual([t.tons, t.value, t.noValue], [null, 1550, 1]);
});

test('tons and value', () => {
  assert.equal(labelYd3(label), 1234.6);
  assert.ok(Number.isNaN(labelYd3('Marker')));
  assert.deepEqual(worth(100, gravel), { tons: 140, value: 1400 });
  assert.deepEqual(worth(100, base), { tons: 150, value: null });
  assert.deepEqual(worth(100, sludge), { tons: null, value: null });
  assert.equal(money('$', 1234.5), '$1,235');
  assert.equal(money('USD', 1234, 2), '1,234.00 USD');
  assert.equal(stockText(list, { material: 'g', label: 'Volume · 100.0 yd³ cut' }), 'Gravel: 140 tons at 1.40 tons/yd³\nWorth $1,400 at $10.00 per ton');
  assert.equal(stockText(list, { material: '', label }), '');
});

test('report totals: by material, undefined last, sums only over what has a figure', () => {
  const t = totals([{ yd3: 5, material: null }, { yd3: 100, material: gravel }, { yd3: 50, material: gravel }, { yd3: 10, material: base }, { yd3: 7, material: sludge }]);
  assert.deepEqual(t.rows.map((r) => [r.material?.name ?? '', r.count, r.yd3]), [['Base $& 1', 1, 10], ['Gravel', 2, 150], ['Sludge', 1, 7], ['', 1, 5]]);
  assert.deepEqual([t.count, t.yd3, t.tons, t.value, t.noTons], [5, 172, 225, 2100, 2]);
  assert.deepEqual([totals([]).tons, totals([{ yd3: 1, material: null }]).value], [null, null]);
});

test('report pictures: the frame holds every point at the asked shape; scale bars are round', () => {
  const [x0, y0, x1, y1] = frameOf([[0, 0], [100, 10]], 1.5);
  assert.ok(x0 < 0 && x1 > 100 && y0 < 0 && y1 > 10);
  assert.ok(Math.abs((x1 - x0) / (y1 - y0) - 1.5) < 1e-9);
  assert.deepEqual(scaleBar(2, 130), { ft: 50, px: 100 });
  assert.ok(Math.abs(toMercator([180, 0])[0] - 20037508.34) < 0.01);
});
