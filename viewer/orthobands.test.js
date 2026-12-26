import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearEmpty, orthoBands } from './orthobands.js';

test('a photo with a see-through band is read with it', () => {
  assert.deepEqual(orthoBands(4, null), { channels: [0, 1, 2, 3], empty: null });
});

test("Virtual Surveyor's three bands stay in color, with black as empty", () => {
  assert.deepEqual(orthoBands(3, 0), { channels: [0, 1, 2], empty: 0 });
  assert.deepEqual(orthoBands(3, null), { channels: [0, 1, 2], empty: null });
  assert.deepEqual(orthoBands(1, 0), { channels: [0], empty: null });
});

test('only pixels empty in every color turn see-through', () => {
  const d = Uint8Array.from([0, 0, 0, 255, 0, 90, 0, 255, 200, 160, 120, 255]);
  assert.equal(clearEmpty(d, 0), true);
  assert.deepEqual([d[3], d[7], d[11]], [0, 255, 255]);
  assert.equal(clearEmpty(Uint8Array.from([1, 2, 3, 255]), 0), false);
});
