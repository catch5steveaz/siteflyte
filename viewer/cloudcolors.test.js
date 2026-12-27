import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canShowGround, classesOf, cloudFilters, colorChoices, heightRange, HEIGHT_STOPS, rampColors } from './cloudcolors.js';

const ids = (...flights) => colorChoices(flights).map((c) => c.id);
const lidar = { cloud: { lidar: true, color: false, intensity: [10, 900], classes: [1, 2, 5, 7] } };
const photo = { cloud: { lidar: false, color: true, intensity: null, classes: [0] } };

test('LiDAR without a camera starts with elevation, never black', () => {
  assert.deepEqual(ids(lidar), ['height', 'intensity', 'class']);
});

test('points from photos start in color, also those converted before `cloud` was written', () => {
  assert.deepEqual(ids(photo), ['photo', 'height']);
  assert.deepEqual(ids({}), ['photo', 'height']);
});

test('comparing offers only what both can show', () => {
  assert.deepEqual(ids(lidar, photo), ['height']);
  assert.equal(canShowGround([lidar, photo]), false);
});

test('ground only needs ground and something else; noise is not something else', () => {
  assert.equal(canShowGround([lidar]), true);
  assert.equal(canShowGround([{ cloud: { classes: [2, 7] } }]), false);
  assert.equal(canShowGround([{}]), false);
  assert.deepEqual(classesOf([lidar]), [1, 2, 5]);
});

test('noise is always filtered out', () => {
  assert.deepEqual([...cloudFilters(false)[0].values], [7, 18]);
  assert.deepEqual(cloudFilters(true), [{ dimension: 'Classification', operator: 'equal', value: 2 }]);
});

test('heights spread over the elevation model, else the cloud', () => {
  assert.deepEqual(heightRange([{ dsmRangeFt: [100, 200] }], [[0, 9000]], 1), [100, 200]);
  assert.deepEqual(heightRange([{}, {}], [[5, 10], [3, 8]], 1), [3, 10]);
  assert.deepEqual(heightRange([{}], [null], 1), [0, 1]);
});

test('a ramp runs from its first color to its last', () => {
  const r = rampColors(HEIGHT_STOPS, 5);
  assert.deepEqual(r.map((c) => c.map((v) => Math.round(v * 255))), HEIGHT_STOPS);
});
