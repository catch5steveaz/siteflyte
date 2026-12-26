import test from 'node:test';
import assert from 'node:assert/strict';
import {
  threeDButton, threeDState, threeDNote, threeDLink, THREE_D_CONVERTING, THREE_D_FAILED, detailLevel, detailThreshold } from './threed.js';

const flight = { dir: '20261117', date: '2026-11-17', layers: ['ortho', 'dsm'] };

test('a flight with no flag has its 3D as its layers say', () => {
  assert.equal(threeDState(flight), null);
  assert.equal(threeDNote(flight), null);
  assert.deepEqual(threeDLink(flight), { text: '3D', title: '' });
  assert.equal(threeDState(null), null);
});

test('a partial flight says its 3D is still converting', () => {
  const f = { ...flight, layers: ['ortho'], partial: true };
  assert.equal(threeDState(f), 'converting');
  assert.equal(threeDNote(f), THREE_D_CONVERTING);
  assert.deepEqual(threeDLink(f), { text: '3D (converting)', title: THREE_D_CONVERTING });
});

test('a flight whose 3D failed says so, even if it is also marked partial', () => {
  const f = { ...flight, layers: ['ortho'], failed3d: true, partial: true };
  assert.equal(threeDState(f), 'failed');
  assert.equal(threeDNote(f), THREE_D_FAILED);
  assert.equal(threeDLink(f).text, '3D (none)');
});

test('only true counts as a flag', () => {
  assert.equal(threeDState({ ...flight, partial: 'yes', failed3d: 1 }), null);
});

test('point cloud detail is normal unless high was chosen', () => {
  assert.equal(detailLevel('high'), 'high');
  for (const v of [null, undefined, '', 'normal', 'HIGH', 'ultra', '0.1']) assert.equal(detailLevel(v), 'normal');
  assert.equal(detailThreshold('normal'), 1);
  assert.equal(detailThreshold('high'), 0.5);
  assert.equal(detailThreshold('anything else'), 1);
});

test('a flight with an elevation model has its surface to open, whatever became of the rest', () => {
  assert.deepEqual(threeDLink({ ...flight, partial: true }), { text: '3D', title: THREE_D_CONVERTING });
  assert.equal(threeDLink({ ...flight, failed3d: true }).text, '3D');
});

test('the big 3D button opens anything there is to see, and says why when there is nothing', () => {
  assert.deepEqual(threeDButton({ layers: ['ortho', 'dsm'], partial: true }), { text: 'Open in 3D', ready: true });
  assert.equal(threeDButton({ layers: ['ortho', 'pointcloud'] }).ready, true);
  assert.equal(threeDButton({ layers: ['ortho'], partial: true }).text, '3D is still converting');
  assert.deepEqual(threeDButton({ layers: ['ortho'] }), { text: 'No 3D: this date has no DSM', ready: false });
});
