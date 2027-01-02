// Where a drone photo was taken and how the camera pointed, read from the photo's own header, and from
// that where a surveyed point should appear in it. Plain functions, no DOM, so `node --test` can load it.

const RAD = Math.PI / 180;
const M_PER_DEG = 111319.49;

/** The EXIF tags needed here, from a JPEG's first bytes: { width, height, focal35, takenAt }. */
export function readExif(buf) {
  const v = new DataView(buf);
  const out = { width: 0, height: 0, focal35: 0, takenAt: '' };
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 10 < v.byteLength && v.getUint8(at) === 0xff) {
    const mark = v.getUint8(at + 1), size = v.getUint16(at + 2);
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      out.height = v.getUint16(at + 5); out.width = v.getUint16(at + 7);
      return out;
    }
    if (mark === 0xe1 && v.getUint32(at + 4) === 0x45786966) { try { tiff(v, at + 10, out); } catch {} } // a damaged header: the rest may do
    if (mark === 0xda) break;
    at += 2 + size;
  }
  return out;
}

function tiff(v, base, out) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o) => v.getUint16(base + o, le), u32 = (o) => v.getUint32(base + o, le);
  const walk = (ifd) => {
    for (let i = 0, n = u16(ifd); i < n; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e), val = u16(e + 2) === 3 ? u16(e + 8) : u32(e + 8);
      if (tag === 0x8769) walk(val);
      else if (tag === 0xa002) out.width = val;
      else if (tag === 0xa003) out.height = val;
      else if (tag === 0xa405) out.focal35 = val;
      else if (tag === 0x9003) out.takenAt = String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + base + val, 19));
    }
  };
  walk(u32(4));
}

/**
 * A photo's place and pointing, or null without a position: { lat, lon, alt, rel, yaw, pitch, roll, f,
 * width, height, rtk, takenAt }. Meters and degrees; `f` is the focal length in pixels; `alt` is the
 * height the drone wrote (on an RTK drone, above the ellipsoid), `rel` the height above take-off.
 */
export function photoPose(buf) {
  const exif = readExif(buf);
  if (!exif) return null;
  const text = new TextDecoder('latin1').decode(buf);
  const n = (name) => {
    const m = new RegExp(`:${name}(?:="|>)\\s*([-+]?[\\d.]+)`).exec(text);
    return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null;
  };
  const lat = n('GpsLatitude') ?? n('Latitude'), lon = n('GpsLongitude') ?? n('GpsLongtitude') ?? n('Longitude');
  if (lat === null || lon === null || (lat === 0 && lon === 0)) return null;
  const { width, height } = exif;
  const calibrated = n('CalibratedFocalLength');
  // DJI writes the calibrated length in pixels; otherwise from the 35 mm equivalent, by the diagonal.
  const f = calibrated > 500 ? calibrated : ((exif.focal35 || 24) / 43.267) * Math.hypot(width, height);
  return {
    lat, lon, alt: n('AbsoluteAltitude') ?? 0, rel: n('RelativeAltitude') ?? 0,
    yaw: n('GimbalYawDegree') ?? n('FlightYawDegree') ?? 0, pitch: n('GimbalPitchDegree') ?? -90, roll: n('GimbalRollDegree') ?? 0,
    f, width, height, rtk: n('RtkFlag') === 50,
    takenAt: /^\d{4}:\d\d:\d\d/.test(exif.takenAt) ? `${exif.takenAt.slice(0, 10).replaceAll(':', '-')}T${exif.takenAt.slice(11)}` : '',
  };
}

/**
 * Where the point { lon, lat, z (meters) } falls in the photo, in pixels: { x, y, inside, off } (`off`: how far from
 * the middle, 1 at the edge), or null behind the camera. `shift` = { up, east, north } meters, from fitShift.
 */
export function project(pose, p, shift) {
  const e = (p.lon - pose.lon) * M_PER_DEG * Math.cos(pose.lat * RAD) + shift.east;
  const n = (p.lat - pose.lat) * M_PER_DEG + shift.north;
  const u = p.z + shift.up - pose.alt;
  const [sy, cy, sp, cp] = [Math.sin(pose.yaw * RAD), Math.cos(pose.yaw * RAD), Math.sin(pose.pitch * RAD), Math.cos(pose.pitch * RAD)];
  const ahead = e * sy * cp + n * cy * cp + u * sp;
  if (ahead <= 1) return null;
  const right = e * cy - n * sy;
  const up = -e * sy * sp - n * cy * sp + u * cp;
  const x = pose.width / 2 + (pose.f * right) / ahead, y = pose.height / 2 - (pose.f * up) / ahead;
  const off = Math.max(Math.abs(x / pose.width - 0.5), Math.abs(y / pose.height - 0.5)) * 2;
  return { x, y, off, inside: off <= 1 };
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/**
 * The drone's heights and the survey's are rarely from the same zero, often 20-30 m apart. Until something
 * is marked, take-off is assumed to be at the points' middle height. Each mark ({ pose, point, x, y }) then
 * tells: the shift that best puts the points where they were clicked.
 */
export function fitShift(poses, points, marks) {
  const start = { up: median(poses.map((p) => p.alt - p.rel)) - median(points.map((p) => p.z)), east: 0, north: 0 };
  if (!marks.length) return start;
  const cost = (s) => marks.reduce((t, m) => {
    const q = project(m.pose, m.point, s);
    return t + Math.min(1, q ? Math.hypot(q.x - m.x, q.y - m.y) / m.pose.width : 1);
  }, 0);
  let best = start, least = cost(start);
  const look = (from, axis, reach, step) => {
    for (let d = -reach; d <= reach; d += step) {
      const s = { ...from, [axis]: from[axis] + d }, c = cost(s);
      if (c < least) { least = c; best = s; }
    }
  };
  look(start, 'up', 80, 1);
  // Sideways only once there is enough to tell it from the camera's tilt.
  const axes = marks.length >= 4 ? ['up', 'east', 'north'] : ['up'];
  for (const step of [1, 0.3, 0.1]) for (let i = 0; i < 4; i++) for (const a of axes) look(best, a, step * 6, step);
  return best;
}

/** The photos that should show the point, the best first: nearer the middle, not yet marked ones included. */
export function photosShowing(photos, point, shift, limit = 40) {
  return photos.flatMap((ph) => {
    const at = project(ph.pose, point, shift);
    return at && at.off <= 1.15 ? [{ ph, at }] : [];
  }).sort((a, b) => a.at.off - b.at.off).slice(0, limit);
}
