import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillHeights, wantsFiner } from './fillheights.js';

test('gaps take the height of the nearest pixel and stay marked as gaps', () => {
  // 5 x 3, heights only in the middle column (x = 2): 7
  const d = new Float32Array(5 * 3 * 2);
  for (let y = 0; y < 3; y++) d.set([7, 1], (y * 5 + 2) * 2);
  assert.equal(fillHeights(d, 5, 3, 2), true);
  for (let i = 0; i < 15; i++) { assert.equal(d[i * 2], 7); assert.equal(d[i * 2 + 1], i % 5 === 2 ? 1 : 0); }
});

test('the nearer of two sides wins, and real heights never change', () => {
  const d = new Float32Array([10, 1, 0, 0, 0, 0, 0, 0, 20, 1]);
  fillHeights(d, 5, 1, 2);
  assert.deepEqual([d[0], d[2], d[6], d[8]], [10, 10, 20, 20]);
});

test('nothing to do when full or empty', () => {
  assert.equal(fillHeights(new Float32Array([1, 1, 2, 1]), 2, 1, 2), false);
  assert.equal(fillHeights(new Float32Array(4), 2, 1, 2), false);
});

test('ground gets finer as you come closer, and always where you stand', () => {
  const tile = { across: 500, fov: 60, pixels: 800, texture: 512, threshold: 1.4 };
  assert.equal(wantsFiner({ ...tile, away: 2000 }), false);
  assert.equal(wantsFiner({ ...tile, away: 200 }), true);
  assert.equal(wantsFiner({ ...tile, across: 20, away: 0 }), true);
});
