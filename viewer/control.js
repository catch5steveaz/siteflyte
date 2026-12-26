// Ground control points (GCPs) and checkpoints from a survey file (CSV or text) onto the map. Read
// here into the same shapes as a KML's (kml.js), so they upload, fade, hide and show in 3D the same way.
//
// Files name their columns or don't, and put northing or easting first. Rather than ask, every way of
// reading the file is tried and the one that lands on the site is taken. No DOM: `node --test` loads it.
import { milesApart } from './kml.js';

export const FOLDER = { gcp: 'Ground control points', check: 'Checkpoints' };
export const COLOR = { gcp: '#ff8c1a', check: '#2f8fff' };
/** Is this overlay one of these files (not a KML)? */
export const isControl = (o) => !!o.drawing?.layers.length && o.drawing.layers.every((l) => l.name === FOLDER.gcp || l.name === FOLDER.check);

const HEAD = {
  name: ['name', 'point', 'pt', 'point name', 'point id', 'pt#', 'pt #', 'id', 'label', 'number', 'point number', 'gcp', 'marker'],
  e: ['easting', 'east', 'e', 'x', 'x/east', 'x/longitude'],
  n: ['northing', 'north', 'n', 'y', 'y/north', 'y/latitude'],
  z: ['elevation', 'elev', 'z', 'height', 'el', 'altitude', 'z/altitude', 'orthometric height'],
  lon: ['longitude', 'lon', 'long', 'lng'],
  lat: ['latitude', 'lat'],
  type: ['type', 'role', 'kind', 'class', 'point type', 'gcp type'],
  about: ['code', 'description', 'desc', 'code description', 'feature code', 'notes', 'note', 'comment'],
};
const num = (s) => (s === undefined || s === '' ? NaN : Number(s.replace(/^"|"$/g, '').replace(/(\d),(?=\d{3}\b)/g, '$1')));

function cells(line, sep) {
  if (sep === ' ') return line.trim().split(/\s+/);
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c !== '"') cur += c; else if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === sep) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  out.push(cur.trim());
  while (out.length > 1 && out.at(-1) === '') out.pop();
  return out;
}

/** 'check', 'gcp', or null when the words don't settle it ("CP1" is used for both). */
export function roleOf(...words) {
  for (const w of words) {
    const s = String(w ?? '').toLowerCase();
    if (/check|\bchk|\bck\d*\b|^ck|^chk|verif|\bqc|^qc/.test(s)) return 'check';
    if (/gcp|control|3d ?gcp|ground/.test(s)) return 'gcp';
  }
  return null;
}

/**
 * The points in a survey file. `toLonLat([x, y])` goes from the site's own system; `siteBox` is the site's
 * [w, s, e, n] in degrees; `crs` is siteCrs's ({ hToFt, vToFt, name }).
 * → { points: [{ name, lon, lat, z, zUnit, e, n, about, role }], notes }. Throws in plain words.
 */
export function readControl(text, { toLonLat, siteBox, crs }) {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(#|\/\/)/.test(l));
  if (!lines.length) throw new Error('This file has no points.');
  const sep = [',', '\t', ';'].find((s) => lines[0].includes(s)) ?? ' ';
  const rows = lines.map((l) => cells(l, sep));
  const head = rows[0].map((h) => h.toLowerCase().replace(/[([].*$/, '').replace(/\s+/g, ' ').trim());
  const col = Object.fromEntries(Object.entries(HEAD).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  const named = (col.e >= 0 && col.n >= 0) || (col.lon >= 0 && col.lat >= 0);
  // Every way to read the columns: [name, x, y, z], x and y in `how`'s coordinates.
  const ways = [];
  let body = rows;
  if (named) {
    body = rows.slice(1);
    if (col.e >= 0 && col.n >= 0) ways.push([col.name, col.e, col.n, col.z], [col.name, col.n, col.e, col.z]);
    if (col.lon >= 0 && col.lat >= 0) ways.push([col.name, col.lon, col.lat, col.z, 'deg']);
  } else {
    if (rows[0].filter((c) => Number.isFinite(num(c))).length < 2) body = rows.slice(1); // a header in words we don't know
    const width = Math.max(0, ...body.map((r) => r.length));
    if (width >= 3) ways.push([0, 2, 1, 3], [0, 1, 2, 3]);
    ways.push([-1, 1, 0, 2], [-1, 0, 1, 2]);
  }
  const M = 3937 / 1200;
  const systems = [
    { how: 'own', k: 1 },
    { how: 'deg' },
    crs.hToFt === 1 ? { how: 'm', k: M, say: 'The file is in meters; its points were converted to the site’s feet.' } : { how: 'ft', k: 1 / M, say: 'The file is in feet; its points were converted to the site’s meters.' },
  ];
  let best = null;
  for (const way of ways) for (const sys of systems) {
    if (way[4] === 'deg' && sys.how !== 'deg') continue;
    const points = [];
    let skipped = 0;
    body.forEach((r, i) => {
      const x = num(r[way[1]]), y = num(r[way[2]]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { skipped++; return; }
      const deg = sys.how === 'deg';
      if (deg && (Math.abs(x) > 180 || Math.abs(y) > 85)) { skipped++; return; }
      const site = deg ? null : [x * sys.k, y * sys.k];
      const [lon, lat] = deg ? [x, y] : toLonLat(site);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 85) { skipped++; return; }
      const z = way[3] >= 0 ? num(r[way[3]]) : NaN;
      points.push({ row: r, i, name: (way[0] >= 0 && r[way[0]]) || String(i + 1), lon, lat, e: site?.[0], n: site?.[1],
        z: Number.isFinite(z) ? z * (sys.k ?? 1) : null, zUnit: deg ? '' : (sys.how === 'own' ? crs.vToFt : crs.hToFt) === 1 ? 'ft' : 'm' });
    });
    if (!points.length) continue;
    // By the middle one, so a single bad row doesn't decide.
    const far = points.map((p) => milesApart(siteBox, [p.lon, p.lat, p.lon, p.lat])).sort((a, b) => a - b)[points.length >> 1];
    if (!best || far < best.far - 0.01) best = { far, points, skipped, sys, way };
  }
  if (!best) throw new Error('No points could be read. The file needs a name, northing, easting and elevation for each point, saved as CSV.');
  if (best.far > 5) throw new Error(`These points don’t land on this site (about ${Math.round(best.far).toLocaleString('en-US')} miles away). Export them in the site’s system, ${crs.name}, or with latitude and longitude.`);
  const notes = [];
  if (best.sys.say) notes.push(best.sys.say);
  if (best.skipped) notes.push(`${best.skipped} ${best.skipped === 1 ? 'row was' : 'rows were'} left out: no usable coordinates.`);
  // Where the file gives both, they should agree; ground (modified) coordinates don't.
  if (named && best.way[4] !== 'deg' && col.lon >= 0 && col.lat >= 0) {
    const off = best.points.map((p) => milesApart([p.lon, p.lat, p.lon, p.lat], [num(p.row[col.lon]), num(p.row[col.lat]), num(p.row[col.lon]), num(p.row[col.lat])]) * 5280).filter(Number.isFinite).sort((a, b) => a - b);
    const mid = off[off.length >> 1];
    if (mid > 3) {
      for (const p of best.points) { const lon = num(p.row[col.lon]), lat = num(p.row[col.lat]); if (Number.isFinite(lon) && Number.isFinite(lat)) Object.assign(p, { lon, lat }); }
      notes.push(`The file’s eastings and northings are about ${Math.round(mid)} ft from its latitudes and longitudes, so the latitudes and longitudes were used.`);
    }
  }
  return {
    notes,
    points: best.points.map(({ row, i, ...p }) => {
      // Without a header, anything after the elevation is the description.
      const about = named ? [col.type, col.about].filter((c) => c >= 0).map((c) => row[c]).filter(Boolean).join(', ') : row.slice(Math.max(...best.way.slice(0, 4)) + 1).filter(Boolean).join(', ');
      return { ...p, about, role: roleOf(named && col.type >= 0 ? row[col.type] : '', p.name, about) };
    }),
  };
}

const fixed = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The points as a map file to upload (kml.js's shape); each point's `role` is settled by now. */
export function controlFile(points, notes = []) {
  const layers = ['gcp', 'check'].map((role) => ({
    name: FOLDER[role], on: true,
    items: points.filter((p) => p.role === role).map((p) => ({
      t: 'point', sym: role, name: p.name.slice(0, 200), color: COLOR[role], alpha: 1, c: [p.lon, p.lat],
      text: [
        role === 'gcp' ? 'Ground control point' : 'Checkpoint',
        p.n !== undefined && `Northing: ${fixed(p.n)}`,
        p.e !== undefined && `Easting: ${fixed(p.e)}`,
        p.z !== null && `Elevation: ${fixed(p.z)} ${p.zUnit}`.trim(),
        `Latitude: ${p.lat.toFixed(8)}`, `Longitude: ${p.lon.toFixed(8)}`,
        p.about,
      ].filter(Boolean).join('\n').slice(0, 4000),
    })),
  })).filter((l) => l.items.length);
  const lon = points.map((p) => p.lon), lat = points.map((p) => p.lat);
  return {
    layers,
    meta: {
      bbox: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)],
      layers: layers.map((l) => ({ name: l.name, color: l.items[0].color, on: true, count: l.items.length })),
      notes: notes.map((n) => n.slice(0, 300)),
    },
  };
}

// ---------- how they look: a GCP as the black and white target flown over, a checkpoint as a ticked square
const SVG = {
  gcp: '<circle cx="14" cy="14" r="12" fill="#fff" stroke="#14171c" stroke-width="1"/><path d="M14 14V4.5A9.5 9.5 0 0 1 23.5 14z M14 14v9.5A9.5 9.5 0 0 1 4.5 14z" fill="#14171c"/><circle cx="14" cy="14" r="10.6" fill="none" stroke="#ff8c1a" stroke-width="2.6"/>',
  check: '<rect x="2.5" y="2.5" width="23" height="23" rx="5" fill="#2f8fff" stroke="#fff" stroke-width="2.4"/><path d="M8.2 14.4l4 4 7.6-8.4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
};
export const controlSvg = (role) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">${SVG[role]}</svg>`);
