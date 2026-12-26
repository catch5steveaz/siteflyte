import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceOf, keyAction, lookAround, moveCamera, navHelp } from './nav.js';

const key = (k, more = {}) => keyAction({ key: k, ...more });
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} vs ${b}`));

test('keys do what they do in Virtual Surveyor', () => {
  assert.deepEqual(key('ArrowUp'), { pan: [0, 1] });
  assert.deepEqual(key('ArrowLeft', { shiftKey: true }), { turn: 1 });
  assert.deepEqual(key('ArrowUp', { shiftKey: true }), { tilt: 1 });
  assert.deepEqual([key('+', { shiftKey: true }), key('='), key('-')], [{ zoom: 1 }, { zoom: 1 }, { zoom: -1 }]);
  assert.deepEqual(key('r'), { mode: true });
});

test('the browser keeps its own shortcuts', () => {
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(key('r', { [m]: true }), null);
  assert.equal(key('a'), null);
});

// Camera south of the target and above it, so it looks north.
const eye = [0, -100, 100], at = [0, 0, 0];

test('3D pan follows the way the camera faces', () => {
  const up = moveCamera(eye, at, { pan: [0, 1] });
  assert.ok(up.target[1] > 0 && Math.abs(up.target[0]) < 1e-9 && up.eye[2] === 100);
  const right = moveCamera(eye, at, { pan: [1, 0] });
  assert.ok(right.target[0] > 0 && Math.abs(right.target[1]) < 1e-9);
});

test('3D turn, tilt and zoom keep the target', () => {
  const left = moveCamera(eye, at, { turn: 1 });
  assert.ok(left.eye[0] > 0); // now looks north-west: turned left
  near([Math.hypot(...left.eye)], [Math.hypot(...eye)]);
  assert.ok(moveCamera(eye, at, { tilt: 1 }).eye[2] < 100);
  near(moveCamera(eye, at, { zoom: 1 }).eye, [0, -80, 80]);
});

test('looking around keeps the camera where it is and turns the same way as going round', () => {
  for (const a of [{ turn: 1 }, { tilt: 1 }, { turn: -2.5 }]) {
    const look = lookAround(eye, at, a), round = moveCamera(eye, at, a);
    near(look.eye, eye);
    near(look.target.map((v, i) => v - look.eye[i]), round.target.map((v, i) => v - round.eye[i]));
  }
});

test('3D rise goes straight up, with what it looks at', () => {
  const up = moveCamera(eye, at, { rise: 1 });
  assert.ok(up.eye[2] > 100 && Math.abs(up.target[2] - up.eye[2] + 100) < 1e-9);
  near([up.eye[0], up.eye[1]], [0, -100]);
});

test('3D tilt stops just past level and short of straight down', () => {
  let c = { eye, target: at };
  for (let i = 0; i < 30; i++) c = moveCamera(c.eye, c.target, { tilt: 1 });
  assert.ok(c.eye[2] < 0 && c.eye[2] > -100); // looking up (camera.js keeps it above ground)
  for (let i = 0; i < 30; i++) c = moveCamera(c.eye, c.target, { tilt: -1 });
  assert.ok(c.eye[2] > 141 && c.eye[1] < 0);
});

test('directions open on this device, and only 3D talks about tilting and piles', () => {
  assert.equal(deviceOf({ touch: false, platform: 'macOS' }), 'mac');
  assert.equal(deviceOf({ touch: false, platform: 'MacIntel' }), 'mac');
  assert.equal(deviceOf({ touch: false, platform: 'Win32' }), 'windows');
  assert.equal(deviceOf({ touch: true, platform: 'iPhone' }), 'phone');
  for (const d of ['mac', 'windows', 'phone']) {
    assert.match(JSON.stringify(navHelp(d, true)), /pile.*Reset camera angle/);
    assert.doesNotMatch(JSON.stringify(navHelp(d, false)), /pile|tilt|Reset/);
  }
});

test('3D has the Mac shortcuts other drone software uses, and Windows keeps Alt for the browser', () => {
  const mac = (k, more) => keyAction({ key: k, ...more }, { mac: true }), win = (k, more) => keyAction({ key: k, ...more }, { mac: false });
  assert.deepEqual(mac('ArrowLeft', { altKey: true }), { pan: [-1, 0] });
  assert.deepEqual(mac('ArrowLeft', { altKey: true, shiftKey: true }), { turn: 1 });
  assert.deepEqual(mac('ArrowUp', { altKey: true, shiftKey: true }), { tilt: 1 });
  assert.deepEqual([mac('=', { metaKey: true }), mac('-', { metaKey: true }), mac('0', { metaKey: true })], [{ zoom: 1 }, { zoom: -1 }, { home: true }]);
  assert.deepEqual([win('w'), win('d'), win('0')], [{ pan: [0, 1] }, { pan: [1, 0] }, { home: true }]);
  assert.equal(win('ArrowLeft', { altKey: true }), null);
  assert.equal(win('-', { ctrlKey: true }), null);
  assert.equal(mac('s', { metaKey: true }), null);
  assert.equal(keyAction({ key: 'w' }), null); // not in 2D
  assert.equal(keyAction({ key: '=', metaKey: true }), null);
});
