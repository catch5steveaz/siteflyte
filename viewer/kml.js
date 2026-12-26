// Reads a KML or KMZ (Google Earth) file into plain shapes: pins, lines and areas by folder, with
// their names, notes and colors. No DOM, so `node --test` can load it; shared by the map page and the
// Manage page. The file's text is only ever shown as text, never as HTML.
//
// readMapFile(file) → { layers: [{ name, on, items }], meta }
//   item: { t: 'point' | 'line' | 'area', name, text, color, alpha, width, fill, fillAlpha, c }
//   c: [lon, lat, lon, lat, …] for a point or line; for an area a list of those, the outline first
//   meta: { bbox: [w, s, e, n], layers: [{ name, color, on, count }], notes }, for the list of layers

const MAX_TEXT = 100 * 1024 * 1024; // unzipped
const MAX_VERTICES = 1_500_000;
const MAX_LAYERS = 300;
const LINE_COLOR = '#ffcc00', PIN_COLOR = '#2f8fff';

// ---------- a small XML reader: elements, attributes, text and CDATA. Names lose their prefix (gx:).
const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const bare = (name) => name.slice(name.indexOf(':') + 1);

export function parseXml(src) {
  const root = { name: '', attrs: {}, kids: [], text: '' };
  const open = [root];
  let at = 0;
  while (at < src.length) {
    const lt = src.indexOf('<', at);
    const top = open[open.length - 1];
    if (lt < 0) { top.text += decode(src.slice(at)); break; }
    if (lt > at) top.text += decode(src.slice(at, lt));
    const skip = (start, end) => {
      if (!src.startsWith(start, lt)) return false;
      const i = src.indexOf(end, lt + start.length);
      if (i < 0) throw new Error('This file is cut short.');
      if (start === '<![CDATA[') top.text += src.slice(lt + 9, i);
      at = i + end.length;
      return true;
    };
    if (skip('<!--', '-->') || skip('<![CDATA[', ']]>') || skip('<?', '?>') || skip('<!', '>')) continue;
    // The tag's end: the next ">" that is not inside a quoted attribute.
    let gt = lt + 1, quote = '';
    for (; gt < src.length; gt++) {
      const ch = src[gt];
      if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break;
    }
    if (gt >= src.length) throw new Error('This file is cut short.');
    const tag = src.slice(lt + 1, gt);
    at = gt + 1;
    if (tag[0] === '/') {
      const name = bare(tag.slice(1).trim());
      for (let i = open.length - 1; i > 0; i--) if (open[i].name === name) { open.length = i; break; }
      continue;
    }
    const m = /^([^\s/]+)([\s\S]*?)(\/?)$/.exec(tag);
    if (!m) continue;
    const el = { name: bare(m[1]), attrs: {}, kids: [], text: '' };
    for (const a of m[2].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) el.attrs[bare(a[1])] = decode(a[3] ?? a[4] ?? '');
    top.kids.push(el);
    if (!m[3]) open.push(el);
  }
  return root;
}

const kid = (el, name) => el?.kids.find((k) => k.name === name);
const textOf = (el, name) => kid(el, name)?.text.trim() ?? '';

// ---------- styles
const byte = (s) => parseInt(s, 16);
/** KML writes colors as aabbggrr. */
export function kmlColor(s) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec((s ?? '').trim());
  return m ? { color: `#${m[4]}${m[3]}${m[2]}`.toLowerCase(), alpha: byte(m[1]) / 255 } : null;
}
// Google Earth's own pins say their color in the picture's name.
const ICON_COLORS = { ylw: '#ffe14d', yellow: '#ffe14d', red: '#ff3b30', blue: '#2f8fff', blu: '#2f8fff', ltblu: '#4fd1ff', grn: '#34c759', green: '#34c759', orange: '#ff8c1a', pink: '#ff4fd8', purple: '#a970ff', purp: '#a970ff', wht: '#ffffff', white: '#ffffff' };
const iconColor = (href) => {
  const m = /(?:paddle\/|pushpin\/|icons\/|^)([a-z]+)[-_.]/i.exec(href ?? '');
  return ICON_COLORS[m?.[1]?.toLowerCase()] ?? null;
};

function styleOf(el) {
  const out = {};
  const line = kid(el, 'LineStyle'), poly = kid(el, 'PolyStyle'), icon = kid(el, 'IconStyle');
  if (line) {
    const c = kmlColor(textOf(line, 'color'));
    if (c) { out.line = c.color; out.lineAlpha = c.alpha; }
    const w = Number(textOf(line, 'width') || NaN);
    if (Number.isFinite(w)) out.width = Math.min(12, Math.max(0, w));
  }
  if (poly) {
    const c = kmlColor(textOf(poly, 'color'));
    if (c) { out.fill = c.color; out.fillAlpha = c.alpha; }
    if (textOf(poly, 'fill') === '0') out.filled = false;
    if (textOf(poly, 'outline') === '0') out.outline = false;
  }
  if (icon) {
    const named = iconColor(textOf(kid(icon, 'Icon'), 'href'));
    const c = kmlColor(textOf(icon, 'color'));
    // White means "the picture as it is".
    if (c && c.color !== '#ffffff') out.pin = c.color; else if (named) out.pin = named;
    if (c) out.pinAlpha = c.alpha;
  }
  return out;
}

/** Every shared style in the file by id; a StyleMap is its "normal" one. */
function sharedStyles(root) {
  const styles = new Map(), maps = new Map();
  const walk = (el) => {
    for (const k of el.kids) {
      if (k.name === 'Style' && k.attrs.id) styles.set(k.attrs.id, styleOf(k));
      else if (k.name === 'StyleMap' && k.attrs.id) {
        const pair = k.kids.find((p) => p.name === 'Pair' && textOf(p, 'key') === 'normal') ?? kid(k, 'Pair');
        if (pair) maps.set(k.attrs.id, kid(pair, 'Style') ? styleOf(kid(pair, 'Style')) : idOf(textOf(pair, 'styleUrl')));
      }
      walk(k);
    }
  };
  walk(root);
  return (url) => {
    let s = idOf(url);
    for (let i = 0; i < 5 && typeof s === 'string'; i++) s = styles.get(s) ?? maps.get(s) ?? {};
    return typeof s === 'object' ? s : {};
  };
}
const idOf = (url) => url.slice(url.indexOf('#') + 1);

// ---------- shapes
const place = (lon, lat) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 85;
const round = (n) => Math.round(n * 1e8) / 1e8; // a millimeter
function coords(text) {
  const out = [];
  // "lon,lat,alt lon,lat,alt"; some programs put spaces after the commas.
  for (const t of text.trim().replace(/\s*,\s*/g, ',').split(/\s+/)) {
    const [lon, lat] = t.split(',').map((n) => (n === '' ? NaN : Number(n)));
    if (place(lon, lat)) out.push(round(lon), round(lat));
  }
  return out;
}
function track(el) {
  const out = [];
  for (const k of el.kids) if (k.name === 'coord') {
    const [lon, lat] = k.text.trim().split(/\s+/).map(Number);
    if (place(lon, lat)) out.push(round(lon), round(lat));
  }
  return out;
}

/** HTML from a balloon as plain lines of text. */
export const plainText = (html) => decode(html
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  .replace(/<\s*(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n')
  .replace(/<\/t[dh]>/gi, '  ')
  .replace(/<[^>]*>/g, ''))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);

function notesOf(mark) {
  const lines = [plainText(textOf(mark, 'description'))];
  const data = kid(mark, 'ExtendedData');
  const add = (k, v) => { if (k && v) lines.push(`${k}: ${v}`); };
  for (const d of data?.kids ?? []) {
    if (d.name === 'Data') add(textOf(d, 'displayName') || d.attrs.name, plainText(textOf(d, 'value')));
    if (d.name === 'SchemaData') for (const s of d.kids) if (s.name === 'SimpleData') add(s.attrs.name, plainText(s.text));
  }
  return lines.filter(Boolean).join('\n').slice(0, 4000);
}

/** The shapes in a KML file's text. Throws, in plain words, when there is nothing to show. */
export function parseKml(src) {
  const root = parseXml(src.replace(/^\ufeff/, ''));
  if (!root.kids.some((k) => ['kml', 'Document', 'Folder', 'Placemark'].includes(k.name))) throw new Error('This is not a KML file.');
  const shared = sharedStyles(root);
  const layers = new Map();
  const left = { GroundOverlay: 0, NetworkLink: 0, Model: 0, empty: 0 };
  let vertices = 0;
  const box = [Infinity, Infinity, -Infinity, -Infinity];

  function put(layer, item) {
    const parts = item.t === 'area' ? item.c : [item.c];
    for (const p of parts) {
      vertices += p.length / 2;
      for (let i = 0; i < p.length; i += 2) {
        if (p[i] < box[0]) box[0] = p[i];
        if (p[i] > box[2]) box[2] = p[i];
        if (p[i + 1] < box[1]) box[1] = p[i + 1];
        if (p[i + 1] > box[3]) box[3] = p[i + 1];
      }
    }
    if (vertices > MAX_VERTICES) throw new Error('This file has too many points for a map in a browser. Split it into smaller files.');
    let l = layers.get(layer.name);
    if (!l) {
      // A file with hundreds of folders: the rest share one.
      if (layers.size >= MAX_LAYERS) return put({ name: 'Other folders', on: true }, item);
      layers.set(layer.name, (l = { name: layer.name, on: layer.on, items: [] }));
    }
    if (layer.on) l.on = true;
    l.items.push(item);
  }

  function shapes(el, base, layer) {
    let n = 0;
    for (const g of el.kids) {
      if (g.name === 'Point') { const c = coords(textOf(g, 'coordinates')).slice(0, 2); if (c.length) { put(layer, { ...base.point, t: 'point', c }); n++; } }
      else if (g.name === 'LineString' || g.name === 'LinearRing') { const c = coords(textOf(g, 'coordinates')); if (c.length >= 4) { put(layer, { ...base.line, t: 'line', c }); n++; } }
      else if (g.name === 'Track') { const c = track(g); if (c.length >= 4) { put(layer, { ...base.line, t: 'line', c }); n++; } }
      else if (g.name === 'Polygon') {
        const ring = (b) => coords(textOf(kid(b, 'LinearRing'), 'coordinates'));
        const rings = [ring(kid(g, 'outerBoundaryIs')), ...g.kids.filter((k) => k.name === 'innerBoundaryIs').map(ring)].filter((r, i) => i === 0 || r.length >= 6);
        if (rings[0].length >= 6) { put(layer, { ...base.area, t: 'area', c: rings }); n++; }
      } else if (g.name === 'MultiGeometry' || g.name === 'MultiTrack') n += shapes(g, base, layer);
      else if (g.name === 'Model') { left.Model++; n++; }
    }
    return n;
  }

  function walk(el, layer) {
    for (const k of el.kids) {
      if (k.name === 'Folder' || k.name === 'Document' || k.name === 'kml') {
        const name = textOf(k, 'name').slice(0, 200);
        walk(k, { name: k.name === 'Folder' && name ? name : layer.name, on: layer.on && textOf(k, 'visibility') !== '0' });
      } else if (k.name === 'Placemark') {
        const own = kid(k, 'Style');
        const s = { ...shared(textOf(k, 'styleUrl') || '#'), ...(own ? styleOf(own) : {}) };
        const about = { name: textOf(k, 'name').replace(/\s+/g, ' ').slice(0, 200), text: notesOf(k) };
        const line = { color: s.line ?? LINE_COLOR, alpha: s.lineAlpha ?? 1, width: s.width ?? 2 };
        const n = shapes(k, {
          point: { ...about, color: s.pin ?? PIN_COLOR, alpha: s.pinAlpha ?? 1 },
          line: { ...about, ...line },
          area: { ...about, ...line, ...(s.outline === false && { width: 0 }), fill: s.fill ?? line.color, fillAlpha: s.filled === false ? 0 : s.fillAlpha ?? 0.25 },
        }, { ...layer, on: layer.on && textOf(k, 'visibility') !== '0' });
        if (!n) left.empty++;
      } else if (k.name in left) left[k.name]++;
    }
  }
  walk(root, { name: 'Not in a folder', on: true });

  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const notes = [];
  if (left.GroundOverlay) notes.push(`Left out: ${many(left.GroundOverlay, 'picture laid on the ground', 'pictures laid on the ground')}. Only pins, lines and areas are imported.`);
  if (left.NetworkLink) notes.push(`Left out: ${many(left.NetworkLink, 'link to another file', 'links to other files')}. Save those as their own KMZ in Google Earth, then import them.`);
  if (left.Model) notes.push(`Left out: ${many(left.Model, '3D model')}.`);
  if (!layers.size) throw new Error(notes.length ? `Nothing to show. ${notes.join(' ')}` : 'This file has no pins, lines or areas in it.');
  const list = [...layers.values()];
  return {
    layers: list,
    meta: {
      bbox: box,
      layers: list.map((l) => ({ name: l.name, color: l.items[0].color, on: l.on, count: l.items.length })),
      notes,
    },
  };
}

// ---------- KMZ: a zip with a KML in it
async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    if ((size += value.length) > MAX_TEXT) { await reader.cancel(); throw new Error('This file is too large once unpacked.'); }
    parts.push(value);
  }
}

/** The main KML inside a KMZ: doc.kml, or the first .kml nearest the top. */
export async function kmlFromKmz(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const broken = () => new Error('This KMZ could not be opened. Save it again in Google Earth and retry.');
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const found = [];
  try {
    let p = v.getUint32(end + 16, true);
    for (let i = v.getUint16(end + 10, true); i > 0; i--) {
      if (v.getUint32(p, true) !== 0x02014b50) throw broken();
      const n = v.getUint16(p + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + n));
      if (/\.kml$/i.test(name) && !name.startsWith('__MACOSX')) found.push({ name, method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
  } catch { throw broken(); }
  const depth = (f) => f.name.split('/').length;
  const main = found.find((f) => f.name.toLowerCase() === 'doc.kml') ?? found.sort((a, b) => depth(a) - depth(b))[0];
  if (!main) throw new Error('There is no KML inside this KMZ.');
  let data;
  try {
    const start = main.at + 30 + v.getUint16(main.at + 26, true) + v.getUint16(main.at + 28, true);
    data = bytes.subarray(start, start + main.size);
  } catch { throw broken(); }
  if (main.method === 0) return data;
  if (main.method !== 8) throw broken();
  return inflate(data);
}

const decodeText = (bytes) => {
  if (bytes.length > MAX_TEXT) throw new Error('This file is too large.');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const named = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8';
  try { return new TextDecoder(/^utf-16/i.test(named) ? 'utf-8' : named).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
};

export const isMapFile = (name) => /\.(kml|kmz)$/i.test(name);

/** Reads a picked .kml or .kmz (told apart by what is in it, not by its name). */
export async function readMapFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
  return { ...parseKml(decodeText(zipped ? await kmlFromKmz(bytes) : bytes)), zipped };
}

/** Miles between two boxes [w, s, e, n] in degrees; 0 when they touch. */
export function milesApart(a, b) {
  const lat = ((a[1] + a[3]) / 2) * (Math.PI / 180);
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]) * 69.17 * Math.cos(lat);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]) * 69.0;
  return Math.hypot(dx, dy);
}

/**
 * Uploads a read map file to a site: `base` is its ".../overlays" address (src/server/overlays.ts).
 * Everyone who sees the site's plans then sees it, or staff only when `hidden`. Resolves to its id.
 */
export async function uploadMapFile(base, file, read, say = () => {}, { hidden = false } = {}) {
  const ok = async (res) => { if (!res.ok) throw new Error((await res.text()) || `The upload failed (${res.status}).`); return res; };
  const packed = await new Response(new Blob([JSON.stringify({ v: 1, layers: read.layers })]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  say('uploading…');
  const { id } = await (await ok(await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'kml', name: file.name.replace(/\.(kml|kmz|csv|txt)$/i, '').trim().slice(0, 80), drawing: read.meta, checkNeeded: hidden }),
  }))).json();
  try {
    const put = (part, body, type) => fetch(`${base}/${id}/${part}`, { method: 'PUT', headers: { 'content-type': type }, body });
    await ok(await put('linework', packed, 'application/gzip'));
    await ok(await put('original', file, read.type ?? `application/vnd.google-earth.${read.zipped ? 'kmz' : 'kml+xml'}`));
    await ok(await fetch(`${base}/${id}/ready`, { method: 'POST' }));
    return id;
  } catch (e) {
    await fetch(`${base}/${id}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
}

/** Fetches an uploaded map file's shapes. */
export async function fetchMapFile(base, id) {
  const res = await fetch(`${base}/${id}/linework`);
  if (!res.ok) throw new Error(`map file ${res.status}`);
  return JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
}
