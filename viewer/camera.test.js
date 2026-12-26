import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headingOf, startAngle, wholeView } from './camera.js';

const close = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} vs ${b}`);

test('the whole site is in view, facing north from above', () => {
  const box = [1000, 2000, 1400, 2200];
  const { eye, target } = wholeView(box, 50, 60, 1.5);
  assert.deepEqual(target, [1200, 2100, 50]);
  assert.ok(eye[2] > 50 && eye[1] < 2100);
  close(headingOf(eye, target), 0);
  const far = Math.hypot(eye[0] - 1200, eye[1] - 2100, eye[2] - 50);
  assert.ok(Math.atan(200 / far) < Math.atan(Math.tan(Math.PI / 6) * 1.5)); // half the width fits
});

test('resetting the angle keeps the spot and the distance', () => {
  const eye = [100, 40, 12], target = [10, 20, 5];
  const r = startAngle(eye, target);
  assert.deepEqual(r.target, target);
  close(Math.hypot(...r.eye.map((v, i) => v - target[i])), Math.hypot(90, 20, 7));
  close(headingOf(r.eye, r.target), 0);
});

test('headings run clockwise from north', () => {
  close(headingOf([0, 0, 0], [1, 0, 0]), 90);
  close(headingOf([0, 0, 0], [0, -1, 0]), 180);
  close(headingOf([0, 0, 0], [-1, 0, 0]), 270);
});
