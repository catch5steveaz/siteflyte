import test from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { makeJob, partOverlap, ready, restore } from './processjob.js';
import { siteCrs } from './crs.js';
import { SYSTEMS } from './crslist.js';
import { zip } from './scripts/zip.mjs';

const nm = SYSTEMS.find((s) => s[1] === '6531');
const crs = { ...siteCrs({ crs: 'EPSG:6531', proj4: nm[3], units: nm[2], crsName: 'NM East' }), code: 'EPSG:6531', vDatum: 'none' };
const forward = (c) => proj4(crs.proj4).forward(c);
const photos = [{ path: 'a/1.JPG', pose: { lon: -104.2, lat: 32.4 } }, { path: 'a/2.JPG', pose: { lon: -104.1, lat: 32.4 } }];
const point = (name, role, n, more) => ({ name, role, lon: -104.15, lat: 32.4, zRaw: 3270.5, unit: 'ft', skips: new Set(), marks: new Map(Array.from({ length: n }, (_, i) => [`a/${i + 1}.JPG`, { x: 100.5, y: 50.5 }])), ...more });
const job = (points) => makeJob({ code: 'HALO', siteName: 'Halo', date: '2026-12-01', crs, photos, points, quality: 'standard', ftToM: 1200 / 3937, forward });

test('the job carries the points in the site’s own system and feet', () => {
  const g = job([point('1', 'gcp', 2)]).gcps[0];
  // pyproj: EPSG:6318 → EPSG:6531
  assert.ok(Math.abs(g.x - 597920.578) < 0.05 && Math.abs(g.y - 509299.868) < 0.05, `${g.x} ${g.y}`);
  assert.equal(g.z, 3270.5);
  assert.deepEqual(g.marks[0], { photo: 'a/1.JPG', px: 100, py: 50 });
  const m = job([point('1', 'gcp', 2, { zRaw: 1000, unit: 'm' })]).gcps[0];
  assert.ok(Math.abs(m.z - 3280.8333) < 1e-3);
});

test('a saved job opens again as it was, without photos that are gone', () => {
  const was = [point('1', 'check', 2)];
  const saved = JSON.parse(JSON.stringify(job(was)));
  assert.deepEqual(restore(saved, new Set(['a/1.JPG', 'a/2.JPG'])), was);
  assert.equal(restore(saved, new Set(['a/1.JPG']))[0].marks.size, 1);
  assert.equal(restore(null, new Set()), null);
  assert.equal(restore({ version: 9, gcps: [{}] }, new Set()), null);
});

test('it can be saved with three well-marked GCPs, or none at all', () => {
  const g = (n, k) => Array.from({ length: n }, (_, i) => point(`G${i}`, 'gcp', k));
  assert.equal(ready(600, crs, []).ok, true);
  assert.equal(ready(600, null, g(5, 5)).ok, false);
  assert.match(ready(600, crs, g(2, 5)).say, /2 GCPs are marked/);
  assert.match(ready(600, crs, [...g(3, 5), point('X', 'check', 2)]).say, /^X: mark in at least 3/);
  assert.match(ready(600, crs, g(5, 5)).say, /no checkpoint/);
  assert.equal(ready(600, crs, [...g(5, 5), point('C', 'check', 5)]).kind, 'good');
});

test('the kit’s zip is a zip', () => {
  const z = zip([{ name: 'a/b.txt', data: Buffer.from('hello') }]);
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  assert.equal(z.readUInt32LE(14), 0x3610a686); // CRC-32 of "hello"
  assert.equal(z.readUInt16LE(z.length - 12), 1);
});

test('parts reach about three photo spacings into each other', () => {
  const grid = (gap) => Array.from({ length: 400 }, (_, i) => ({ pose: { lon: -104 + ((i % 20) * gap) / 93900, lat: 32.4 + (Math.floor(i / 20) * gap) / 110950 } }));
  assert.ok(Math.abs(partOverlap(grid(30)) - 80) < 15, String(partOverlap(grid(30))));
  assert.equal(partOverlap(grid(5)), 30);
  assert.equal(partOverlap(grid(200)), 150);
});
