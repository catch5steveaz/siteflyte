import test from 'node:test';
import assert from 'node:assert/strict';
import { fitShift, photoPose, photosShowing, project } from './photogeo.js';

// A JPEG header with EXIF (size, 35 mm focal length, time) and DJI's XMP.
function header(xmp, { le = true } = {}) {
  const b = new ArrayBuffer(2048), v = new DataView(b), u = new Uint8Array(b);
  const put = (o, s) => { for (let i = 0; i < s.length; i++) u[o + i] = s.charCodeAt(i); };
  v.setUint16(0, 0xffd8); v.setUint16(2, 0xffe1); v.setUint16(4, 300); put(6, 'Exif\0\0');
  const t = 12;
  put(t, le ? 'II' : 'MM'); v.setUint16(t + 2, 42, le); v.setUint32(t + 4, 8, le);
  v.setUint16(t + 8, 1, le); // IFD0: one entry, the EXIF block
  v.setUint16(t + 10, 0x8769, le); v.setUint16(t + 12, 4, le); v.setUint32(t + 18, 40, le);
  v.setUint16(t + 40, 4, le);
  [[0xa002, 4, 5280], [0xa003, 4, 3956], [0xa405, 3, 24], [0x9003, 2, 200]].forEach(([tag, type, val], i) => {
    const e = t + 42 + i * 12;
    v.setUint16(e, tag, le); v.setUint16(e + 2, type, le);
    if (type === 3) v.setUint16(e + 8, val, le); else v.setUint32(e + 8, val, le);
  });
  put(t + 200, '2026:11:17 07:54:40');
  put(400, xmp);
  return b;
}
const DJI = 'drone-dji:GpsLatitude="+32.4" drone-dji:GpsLongitude="-104.2" drone-dji:AbsoluteAltitude="+1030.5" drone-dji:RelativeAltitude="+80.0" drone-dji:GimbalYawDegree="+90.0" drone-dji:GimbalPitchDegree="-90.00" drone-dji:RtkFlag="50"';

test('a photo says where it was and how it pointed', () => {
  for (const le of [true, false]) {
    const p = photoPose(header(DJI, { le }));
    assert.deepEqual({ lat: p.lat, lon: p.lon, alt: p.alt, rel: p.rel, yaw: p.yaw, pitch: p.pitch, width: p.width, height: p.height, rtk: p.rtk, takenAt: p.takenAt },
      { lat: 32.4, lon: -104.2, alt: 1030.5, rel: 80, yaw: 90, pitch: -90, width: 5280, height: 3956, rtk: true, takenAt: '2026-11-17T07:54:40' });
    assert.ok(Math.abs(p.f - 3660) < 5, `f ${p.f}`);
  }
  assert.equal(photoPose(header(`${DJI} drone-dji:CalibratedFocalLength="3725.1"`)).f, 3725.1);
  assert.equal(photoPose(header('no position')), null);
  assert.equal(photoPose(new ArrayBuffer(100)), null);
});

const pose = { lat: 32.4, lon: -104.2, alt: 1030, rel: 80, yaw: 0, pitch: -90, roll: 0, f: 3700, width: 5280, height: 3956 };
const none = { up: 0, east: 0, north: 0 };
const north10 = { lat: 32.4 + 10 / 111319.49, lon: -104.2, z: 950 };

test('straight down: north is up in the photo, and the heading turns it', () => {
  const a = project(pose, { lat: 32.4, lon: -104.2, z: 950 }, none);
  assert.ok(Math.abs(a.x - 2640) < 1e-6 && Math.abs(a.y - 1978) < 1e-6);
  const b = project(pose, north10, none);
  assert.ok(Math.abs(b.x - 2640) < 1e-6 && Math.abs(b.y - (1978 - 462.5)) < 0.1);
  const c = project({ ...pose, yaw: 90 }, north10, none); // flying east, north is to the left
  assert.ok(Math.abs(c.x - (2640 - 462.5)) < 0.1 && Math.abs(c.y - 1978) < 0.1);
});

test('tilted: a point ahead at 45° is in the middle, one behind is not in the photo', () => {
  const p = project({ ...pose, pitch: -45 }, { lat: 32.4 + 80 / 111319.49, lon: -104.2, z: 950 }, none);
  assert.ok(Math.abs(p.x - 2640) < 0.1 && Math.abs(p.y - 1978) < 0.1);
  assert.equal(project({ ...pose, pitch: 0 }, { lat: 32.3, lon: -104.2, z: 1030 }, none), null);
});

test('one click finds how far apart the drone’s and the survey’s heights are', () => {
  const poses = [0, 1, 2, 3].map((i) => ({ ...pose, lat: 32.4 + (i * 12) / 111319.49 }));
  const point = { ...north10, z: 975 }; // the survey is 25 m above the drone's numbers
  const truth = { up: -25, east: 0, north: 0 };
  const mark = (p) => { const q = project(p, point, truth); return { pose: p, point, x: q.x, y: q.y }; };
  const one = fitShift(poses, [{ ...point, z: 960 }], [mark(poses[3])]);
  assert.ok(Math.abs(one.up + 25) < 1, `up ${one.up}`);
  const all = fitShift(poses, [point], poses.map(mark));
  assert.ok(Math.abs(all.up + 25) < 0.3 && Math.abs(all.east) < 0.2 && Math.abs(all.north) < 0.2, JSON.stringify(all));
});

test('photos that show a point come best first, and those that can’t are left out', () => {
  const photos = [60, 5, 400, 20].map((m, i) => ({ name: `p${i}`, pose: { ...pose, lat: 32.4 + m / 111319.49 } }));
  assert.deepEqual(photosShowing(photos, { lat: 32.4, lon: -104.2, z: 950 }, none).map((x) => x.ph.name), ['p1', 'p3']);
});
