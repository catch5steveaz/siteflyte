import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxToExtent, closeUp, countBySeverity, extentToBox, filterPhotos, nameWhen, worstByPhoto, worstFirst } from './issues.js';

const photos = [{ id: 'a', flightDir: '20260730' }, { id: 'b', flightDir: '20260730' }, { id: 'c', flightDir: '20260801' }];
const issues = [{ n: 1, photoId: 'a', severity: 2 }, { n: 2, photoId: 'a', severity: 5 }, { n: 3, photoId: 'c', severity: 3 }, { n: 4, photoId: 'c', severity: 5 }];

test('worst per photo, counts and order', () => {
  assert.deepEqual([...worstByPhoto(issues)], [['a', 5], ['c', 5]]);
  assert.deepEqual(countBySeverity(issues), { 1: 0, 2: 1, 3: 1, 4: 0, 5: 2 });
  assert.deepEqual(worstFirst(issues).map((i) => i.n), [2, 4, 3, 1]);
});

test('filters by issues, severity and day', () => {
  const ids = (f, d) => filterPhotos(photos, issues, f, d).map((p) => p.id);
  assert.deepEqual(ids('all'), ['a', 'b', 'c']);
  assert.deepEqual(ids('issues'), ['a', 'c']);
  assert.deepEqual(ids('4', '20260801'), ['c']);
});

test('a box survives the trip to photo pixels and back', () => {
  const b = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  const e = boxToExtent(b, 4000, 3000);
  assert.deepEqual(e.map(Math.round), [400, 1200, 1600, 2400]);
  const back = extentToBox(e, 4000, 3000);
  for (const k of Object.keys(b)) assert.ok(Math.abs(back[k] - b[k]) < 1e-9);
});

test('a box dragged past the edge stops there, whichever way it was drawn', () => {
  assert.deepEqual(extentToBox([4500, 3500, 2000, -10], 4000, 3000), { x: 0.5, y: 0, w: 0.5, h: 1 });
});

test('the close-up stays inside the photo', () => {
  const c = closeUp({ x: 0, y: 0.9, w: 0.1, h: 0.1 }, 1000, 1000);
  assert.deepEqual([c.x, Math.round(c.y), Math.round(c.w), Math.round(c.h)], [0, 865, 135, 135]);
});

test('names', () => {
  assert.deepEqual(nameWhen({ name: 'DJI_1', takenAt: '2026-07-30T13:05:00' }), { name: 'DJI_1', time: '2026-07-30 1:05 PM' });
  assert.equal(nameWhen({}).name, 'Photo');
});
