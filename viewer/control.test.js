import { test } from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { controlFile, isControl, readControl, roleOf } from './control.js';

const P = proj4('+proj=tmerc +lat_0=31 +lon_0=-104.333333333333 +k=0.999909091 +x_0=165000 +y_0=0 +ellps=GRS80 +units=us-ft +no_defs');
const LON = -103.8323, LAT = 32.324;
const at = (dx, dy) => { const [e, n] = P.forward([LON, LAT]); return [e + dx, n + dy]; };
const opts = { toLonLat: (p) => P.inverse(p), siteBox: [-103.836, 32.322, -103.828, 32.326], crs: { hToFt: 1, vToFt: 1, name: 'NM East' } };
const [E, N] = at(0, 0), [E2, N2] = at(300, -200);
const near = (p, dx = 0) => { const [e, n] = P.forward([p.lon, p.lat]); assert.ok(Math.hypot(e - E - dx, n - N) < 0.02, `${p.name} is ${Math.hypot(e - E - dx, n - N)} ft off`); };

test('northing or easting first, with or without a header: it lands on the site', () => {
  for (const [head, row] of [
    ['', `GCP1,${N},${E},3290.12,target`], ['', `GCP1,${E},${N},3290.12,target`],
    ['Name,Easting,Northing,Elevation\n', `GCP1,${E},${N},3290.12`], ['Point,Y,X,Z\n', `GCP1,${N},${E},3290.12`],
    ['Name\tNorthing (ftUS)\tEasting (ftUS)\tElevation (ftUS)\n', `GCP1\t${N}\t${E}\t3290.12`],
    ['', `GCP1 ${N} ${E} 3290.12`], ['Marker names here,somewhere,else,up\n', `GCP1,${N},${E},3290.12`],
  ]) {
    const { points: [p] } = readControl(head + row, opts);
    near(p);
    assert.deepEqual([p.name, p.z, p.zUnit, p.role], ['GCP1', 3290.12, 'ft', 'gcp']);
  }
});

test('three columns: no names, or no elevations', () => {
  const a = readControl(`${N},${E},3290\n${N2},${E2},3291`, opts).points;
  assert.deepEqual(a.map((p) => [p.name, p.z]), [['1', 3290], ['2', 3291]]);
  const b = readControl(`A,${N},${E}\nB,${N2},${E2}`, opts).points;
  assert.deepEqual(b.map((p) => [p.name, p.z]), [['A', null], ['B', null]]);
});

test('degrees, and meters on a site in feet', () => {
  near(readControl(`Name,Latitude,Longitude,Elevation\nG1,${LAT},${LON},1002`, opts).points[0]);
  near(readControl(`G1,${LAT},${LON},1002`, opts).points[0]);
  const k = 1200 / 3937, m = readControl(`G1,${N * k},${E * k},1000`, opts);
  near(m.points[0]);
  assert.ok(Math.abs(m.points[0].z - 3280.83) < 0.01);
  assert.match(m.notes[0], /in meters/);
});

test('ground coordinates that disagree with the file’s own latitude and longitude', () => {
  const r = readControl(`Name,Easting,Northing,Elevation,Longitude,Latitude\nG1,${E + 250},${N},3290,${LON},${LAT}`, opts);
  near(r.points[0]);
  assert.match(r.notes[0], /about 250 ft/);
});

test('says so when the points are elsewhere, or there are none', () => {
  assert.throws(() => readControl('G1,33.4,-112.1,1000', opts), /don’t land on this site.*NM East/);
  assert.throws(() => readControl('hello', opts), /No points/);
  assert.throws(() => readControl('\n', opts), /no points/);
});

test('which is which: the type column, then the name, then the description; "CP" is left to a person', () => {
  assert.equal(roleOf('Check point'), 'check');
  assert.equal(roleOf('3D GCP'), 'gcp');
  assert.equal(roleOf('', 'CHK-2'), 'check');
  assert.equal(roleOf('', 'CK4'), 'check');
  assert.equal(roleOf('', 'CP1', 'aerial target'), null);
  const { points } = readControl(`Label,Type,X,Y,Z\nCP1,Check Point,${E},${N},1\nCP2,3D GCP,${E2},${N2},2`, opts);
  assert.deepEqual(points.map((p) => p.role), ['check', 'gcp']);
});

test('makes a map file with a folder for each kind', () => {
  const { points } = readControl(`GCP1,${N},${E},3290.12\nCHK1,${N2},${E2},3291.5`, opts);
  const f = controlFile(points);
  assert.deepEqual(f.meta.layers.map((l) => [l.name, l.count]), [['Ground control points', 1], ['Checkpoints', 1]]);
  assert.match(f.layers[1].items[0].text, /^Checkpoint\nNorthing: .*\nEasting: .*\nElevation: 3,291\.50 ft\n/);
  assert.ok(isControl({ drawing: f.meta }));
  assert.ok(!isControl({ drawing: { layers: [{ name: 'Wells' }] } }));
});
