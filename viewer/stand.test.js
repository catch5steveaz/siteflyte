import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peakFrom, standAt } from './stand.js';

// A 40 ft cone, 55 ft across to its foot, at (500, 500) on flat ground at 1000; the site is 1000 x 1000.
const cone = (x, y, cx, cy, top, r) => Math.max(0, top * (1 - Math.hypot(x - cx, y - cy) / r));
const inside = (x, y) => x >= 0 && y >= 0 && x <= 1000 && y <= 1000;
const yard = (x, y) => (inside(x, y) ? 1000 + cone(x, y, 500, 500, 40, 55) : null);

test('uphill leads to the peak', () => {
  const [x, y, z] = peakFrom(470, 520, yard, 1);
  assert.ok(Math.hypot(x - 500, y - 500) < 3 && z > 1038);
});

test('stands at the foot on the side the camera was, looking up', () => {
  const s = standAt([510, 490, 1030], [500, 100], yard, 1, 1);
  assert.ok(s.eye[1] < 445 && s.eye[1] > 360 && Math.abs(s.eye[0] - 500) < 15, String(s.eye));
  assert.ok(Math.abs(s.eye[2] - 1006) < 0.5);
  assert.ok(s.target[2] > s.eye[2] + 15);
});

test('works in meters', () => {
  const m = 0.3048, meters = (x, y) => { const z = yard(x / m, y / m); return z === null ? null : z * m; };
  const s = standAt([510 * m, 490 * m, 1030 * m], [500 * m, 100 * m], meters, m, m);
  assert.ok(Math.abs(s.eye[2] / m - 1006) < 0.5 && s.eye[1] / m < 445);
});

test('goes round when another pile is in the way or the site ends', () => {
  const two = (x, y) => { const z = yard(x, y); return z === null ? null : Math.max(z, 1000 + cone(x, y, 500, 400, 60, 60)); };
  const a = standAt([500, 505, 1036], [500, 0], two, 1, 1);
  assert.ok(Math.abs(two(a.eye[0], a.eye[1]) + 6 - a.eye[2]) < 1e-6 && a.eye[2] < 1012, String(a.eye));
  const edge = (x, y) => (y < 440 ? null : yard(x, y));
  assert.ok(standAt([500, 495, 1036], [500, 0], edge, 1, 1).eye[1] >= 440);
});

test('on flat ground, stands on the spot and looks level the way the camera faced', () => {
  const s = standAt([200, 200, 1000], [200, 0], yard, 1, 1);
  assert.deepEqual(s.eye, [200, 200, 1006]);
  assert.ok(Math.abs(s.target[2] - 1006) < 1e-9 && s.target[1] > 200);
});
