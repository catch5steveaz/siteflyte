// The photo inspection page: every photo of the site on a map and in a list, and issues marked on
// them (a box, a severity from 1 to 5, a description). It needs no flight or coordinate system, so
// a site can be photos alone. The open photo's id is the address's hash.
//   <data base>/panoramas   the photos (src/server/panoramas.ts)
//   <data base>/issues      the issues (src/server/issues.ts); 404 on a "Public" share link
import 'ol/ol.css';
import OlMap from 'ol/Map.js';
import View from 'ol/View.js';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import { fromExtent } from 'ol/geom/Polygon.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import ImageLayer from 'ol/layer/Image.js';
import OSM from 'ol/source/OSM.js';
import XYZ from 'ol/source/XYZ.js';
import VectorSource from 'ol/source/Vector.js';
import Static from 'ol/source/ImageStatic.js';
import Projection from 'ol/proj/Projection.js';
import Draw, { createBox } from 'ol/interaction/Draw.js';
import PointerInteraction from 'ol/interaction/Pointer.js';
import { fromLonLat } from 'ol/proj.js';
import { Style, Stroke, Fill, Text, Circle as CircleStyle } from 'ol/style.js';
import { DATA_BASE, loadSite, decorateHeader } from './site.js';
import { SEVERITY, boxToExtent, extentToBox, filterPhotos, nameWhen, worstByPhoto } from './issues.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const badge = (s) => { const b = el('span', { className: 'sev', textContent: s, title: `Severity ${s}: ${SEVERITY[s].word}` }); b.style.cssText = `background:${SEVERITY[s].color};color:${SEVERITY[s].ink}`; return b; };
const note = (msg, bad = false) => { $('note').textContent = msg; $('note').classList.toggle('bad', bad); };
const empty = (msg) => { $('empty').textContent = msg; $('empty').hidden = !msg; };

let site;
try { site = await loadSite(); } catch { empty('This site could not be opened. Check the link, or sign in again.'); throw new Error('no site'); }
$('site-name').textContent = site.name ?? site.site;
document.title = `Photos and issues · ${site.name ?? site.site} · Top Flight Aerial`;
$('to-map').href = `./map.html${location.search}`;
$('to-map').hidden = !(site.flights.length && site.proj4);
$('to-report').href = `./report.html${location.search}`;
decorateHeader(site);

let photos = [];
let issues = [];
let canEdit = false;
let issuesShown = site.markups !== 'none';
let shown = []; // what the filters leave
let open = null; // the open photo
let draft = null; // the issue in the form: { id?, box, severity, description }, id missing until saved
let dirty = false;

const get = async (what) => {
  const res = await fetch(`${DATA_BASE}/${what}`, { cache: 'no-store' });
  if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
  return res.json();
};
async function send(method, path, body) {
  let res;
  try {
    res = await fetch(`${DATA_BASE}/issues${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Could not reach the server. Nothing was saved; try again.'); }
  if (!res.ok) throw new Error((await res.text()).slice(0, 200) || 'That did not save. Try again.');
  return res.json();
}

try {
  photos = (await get('panoramas')).panoramas.filter((p) => p.kind === 'photo' && p.ready !== false)
    .sort((a, b) => (a.takenAt ?? '9').localeCompare(b.takenAt ?? '9') || a.name.localeCompare(b.name));
  if (issuesShown) ({ issues, canEdit } = await get('issues'));
} catch (e) { empty('The photos could not be loaded. Reload the page to try again.'); throw e; }
$('mark').hidden = !canEdit;
$('to-report').hidden = !issuesShown || !photos.length;
if (!issuesShown) {
  $('filter').hidden = true;
  document.querySelector('.ph-show').hidden = true;
} else {
  $('legend').append(...Object.entries(SEVERITY).map(([n, s]) => {
    const dot = el('i'); dot.style.background = s.color;
    return el('span', {}, dot, `${n} ${s.word}`);
  }));
}

// ---------- the map of pins
const NO_ISSUE = '#8fa3bd';
const pins = new VectorSource();
const pinLayer = new VectorLayer({
  source: pins,
  style: (f) => {
    const s = worst.get(f.get('photo').id);
    const on = f.get('photo') === open;
    return new Style({
      image: new CircleStyle({
        radius: on ? 11 : s ? 9 : 7,
        fill: new Fill({ color: s ? SEVERITY[s].color : NO_ISSUE }),
        stroke: new Stroke({ color: on ? '#ffffff' : '#14171c', width: on ? 4 : 1.5 }),
      }),
      zIndex: on ? 100 : s ?? 0,
    });
  },
});
let worst = worstByPhoto(issues);
const SOURCES = {
  streets: () => new OSM(),
  satellite: () => new XYZ({
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16, crossOrigin: 'anonymous', attributions: 'Imagery: USGS The National Map',
  }),
};
const base = new TileLayer({ source: SOURCES.streets() });
$('basemap').onchange = (e) => base.setSource(SOURCES[e.target.value]());
const map = new OlMap({ target: 'map', layers: [base, pinLayer], view: new View({ center: fromLonLat([-98, 39]), zoom: 4, maxZoom: 21 }) });
const pinAt = (pixel) => map.forEachFeatureAtPixel(pixel, (f) => f, { hitTolerance: 6 });
map.on('click', (e) => { const f = pinAt(e.pixel); if (f) openPhoto(f.get('photo')); });
map.on('pointermove', (e) => { map.getTargetElement().style.cursor = !e.dragging && pinAt(e.pixel) ? 'pointer' : ''; });

// ---------- the list
function renderList(fit = false) {
  worst = worstByPhoto(issues);
  shown = filterPhotos(photos, issues, $('filter').value, $('day').value || 'all');
  $('total').textContent = `${shown.length === photos.length ? '' : `${shown.length} of `}${photos.length} photo${photos.length === 1 ? '' : 's'}`;
  empty(photos.length ? (shown.length ? '' : 'No photos match this filter.') : site.manage ? 'No photos yet. Click Manage, open a date, then Add photos.' : 'No photos yet.');
  $('grid').replaceChildren(...shown.map((p) => {
    const { name } = nameWhen(p);
    const b = el('button', { title: name, onclick: () => openPhoto(p) },
      el('img', { loading: 'lazy', alt: '', src: `${DATA_BASE}/panoramas/${p.id}/thumb.jpg` }), el('span', { className: 'cap', textContent: name }));
    if (worst.has(p.id)) b.append(badge(worst.get(p.id)));
    b.classList.toggle('on', p === open);
    if (p === open) b.setAttribute('aria-current', 'true');
    return b;
  }));
  pins.clear();
  pins.addFeatures(shown.map((p) => { const f = new Feature(new Point(fromLonLat([p.lon, p.lat]))); f.set('photo', p); return f; }));
  if (fit && shown.length) map.getView().fit(pins.getExtent(), { padding: [50, 50, 50, 50], maxZoom: 18 });
  renderPosition();
}
function renderPosition() {
  const at = shown.indexOf(open);
  $('pos').textContent = at < 0 ? '' : `${at + 1} of ${shown.length}`;
  $('prev').disabled = $('next').disabled = shown.length < (at < 0 ? 1 : 2);
}
const days = [...new Set(photos.map((p) => p.flightDir))].sort();
if (days.length > 1) {
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  $('day').append(new Option('All dates', 'all'), ...days.map((d) => new Option(iso(d), d)));
  $('day').hidden = false;
}
$('filter').onchange = $('day').onchange = () => renderList(true);

// ---------- the open photo
let photoMap = null, draw = null;
const boxes = new VectorSource();
const boxStyle = (f) => {
  const i = f.get('issue');
  const on = draft && (i === draft || (draft.id && i.id === draft.id));
  const c = i.severity ? SEVERITY[i.severity] : { color: '#ffffff', ink: '#14171c' };
  const styles = [
    new Style({ stroke: new Stroke({ color: 'rgba(0,0,0,.6)', width: on ? 6 : 5 }) }),
    new Style({
      stroke: new Stroke({ color: c.color, width: on ? 4 : 3 }),
      fill: new Fill({ color: on ? `${c.color}26` : 'rgba(0,0,0,0.01)' }),
    }),
  ];
  const [x0, y0, x1, y1] = f.getGeometry().getExtent();
  if (i.severity) styles.push(new Style({
    geometry: new Point([x0, y1]),
    text: new Text({ text: String(i.severity), font: 'bold 14px system-ui, sans-serif', fill: new Fill({ color: c.ink }), backgroundFill: new Fill({ color: c.color }), padding: [3, 6, 2, 7], textAlign: 'left', textBaseline: 'top', offsetX: 5, offsetY: 6 }),
  }));
  if (on && mayEdit(draft)) for (const p of [[x0, y0], [x0, y1], [x1, y0], [x1, y1]]) styles.push(new Style({
    geometry: new Point(p),
    image: new CircleStyle({ radius: 6, fill: new Fill({ color: '#ffffff' }), stroke: new Stroke({ color: '#14171c', width: 2 }) }),
  }));
  return styles;
};
const mayEdit = (i) => canEdit && (!i.id || i.mine);

function renderBoxes() {
  boxes.clear();
  if (!open || !$('show-boxes').checked) return;
  const mine = issues.filter((i) => i.photoId === open.id).map((i) => (draft?.id === i.id ? draft : i));
  if (draft && !draft.id) mine.push(draft);
  boxes.addFeatures(mine.map((i) => { const f = new Feature(fromExtent(boxToExtent(i, open.width, open.height))); f.set('issue', i); return f; }));
}
$('show-boxes').onchange = renderBoxes;

function renderIssues() {
  $('issue-list').replaceChildren(...issues.filter((i) => i.photoId === open.id).sort((a, b) => b.severity - a.severity).map((i) => {
    const b = el('button', { type: 'button', onclick: () => select(i) }, badge(i.severity), el('span', { textContent: i.description || `Issue ${i.n}` }));
    b.classList.toggle('on', draft?.id === i.id);
    return b;
  }));
}
function renderForm() {
  const edit = !!draft && mayEdit(draft);
  $('form').hidden = !edit;
  $('read').hidden = !draft || edit;
  if (draft && !edit) $('read').textContent = `Severity ${draft.severity} (${SEVERITY[draft.severity].word}) · ${draft.description || 'No description'}`;
  if (edit) {
    for (const r of $('severity').querySelectorAll('input')) r.checked = Number(r.value) === draft.severity;
    $('severity-word').textContent = draft.severity ? `· ${draft.severity} ${SEVERITY[draft.severity].word}` : '· 1 is minor, 5 is critical';
    if ($('description').value !== draft.description) $('description').value = draft.description;
    $('delete').hidden = !draft.id;
    $('save').textContent = draft.id ? 'Save changes' : 'Save issue';
    $('save').disabled = !!draft.id && !dirty;
  }
  renderIssues();
  renderBoxes();
}
$('severity').append(...Object.entries(SEVERITY).map(([n, s]) => {
  const l = el('label', { title: s.word }, el('input', { type: 'radio', name: 'severity', value: n, ariaLabel: `${n} ${s.word}`, onchange: () => { draft.severity = Number(n); dirty = true; note(''); renderForm(); } }), el('span', { textContent: n }));
  l.style.cssText = `--c:${s.color};--k:${s.ink}`;
  return l;
}));
$('description').oninput = (e) => { draft.description = e.target.value; dirty = true; $('save').disabled = false; };

/** Before leaving an issue: unsaved work is never dropped without asking. */
const mayLeave = () => !dirty || confirm('This issue has changes that are not saved. Discard them?');
async function select(i) {
  if (draft?.id === i.id || !mayLeave()) return;
  stopDrawing();
  draft = { ...i };
  dirty = false;
  note('');
  renderForm();
}
function deselect() { draft = null; dirty = false; note(''); renderForm(); }

function stopDrawing() {
  if (draw) photoMap?.removeInteraction(draw);
  draw = null;
  $('mark').setAttribute('aria-pressed', 'false');
  $('mark').textContent = 'Mark an issue';
  $('photo-view').classList.remove('drawing');
}
$('mark').onclick = () => {
  if (draw) { stopDrawing(); note(''); return; }
  if (!mayLeave()) return;
  deselect();
  $('show-boxes').checked = true;
  renderBoxes();
  draw = new Draw({ type: 'Circle', geometryFunction: createBox(), freehand: true, style: new Style({ stroke: new Stroke({ color: '#ffffff', width: 3 }), fill: new Fill({ color: 'rgba(255,255,255,.15)' }) }) });
  draw.on('drawend', (e) => {
    const box = extentToBox(e.feature.getGeometry().getExtent(), open.width, open.height);
    if (box.w < 0.005 || box.h < 0.005) { note('Press on one corner of the problem and drag to the opposite corner.'); return; }
    // The interaction is taken away after it has finished with this very event.
    setTimeout(() => {
      stopDrawing();
      draft = { ...box, severity: 0, description: '' };
      dirty = true;
      note('');
      renderForm();
      $('form').scrollIntoView({ block: 'nearest' });
    });
  });
  photoMap.addInteraction(draw);
  $('mark').setAttribute('aria-pressed', 'true');
  $('mark').textContent = 'Cancel marking';
  $('photo-view').classList.add('drawing');
  note('Drag a box around the problem.');
};

$('form').onsubmit = async (e) => {
  e.preventDefault();
  if (!draft.severity) { note('Pick a severity from 1 to 5 first.', true); return; }
  $('save').disabled = true;
  const { x, y, w, h, severity, description } = draft;
  const was = draft, photoId = open.id;
  try {
    const saved = await send(was.id ? 'PATCH' : 'POST', was.id ? `/${was.id}` : '', { x, y, w, h, severity, description, ...(was.id ? {} : { photoId }) });
    issues = was.id ? issues.map((i) => (i.id === saved.id ? saved : i)) : [...issues, saved];
    if (draft === was) { draft = { ...saved }; dirty = false; }
    renderList();
    if (open) renderForm();
    note('Saved.');
  } catch (err) { note(err.message, true); $('save').disabled = false; }
};
$('cancel').onclick = deselect;
$('delete').onclick = async () => {
  if (!confirm('Delete this issue? An owner can restore it for 30 days from the Manage page.')) return;
  const { id } = draft;
  try {
    await send('DELETE', `/${id}`);
    issues = issues.filter((i) => i.id !== id);
    deselect();
    renderList();
    note('Deleted.');
  } catch (err) { note(err.message, true); }
};

/** Moves the selected box, or one of its corners. Clicking another box selects it. */
class BoxDrag extends PointerInteraction {
  constructor() {
    let grab = null;
    const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 14;
    super({
      handleDownEvent: (e) => {
        if (draw || !draft || !mayEdit(draft) || !$('show-boxes').checked) return false;
        const [x0, y0, x1, y1] = boxToExtent(draft, open.width, open.height);
        const px = (c) => photoMap.getPixelFromCoordinate(c);
        const corner = [[x0, y0, x1, y1], [x0, y1, x1, y0], [x1, y0, x0, y1], [x1, y1, x0, y0]].find(([x, y]) => near(px([x, y]), e.pixel));
        const [cx, cy] = e.coordinate;
        if (corner) grab = { fixed: [corner[2], corner[3]] };
        else if (cx > x0 && cx < x1 && cy > y0 && cy < y1) grab = { from: e.coordinate, box: [x0, y0, x1, y1] };
        else return false;
        return true;
      },
      handleDragEvent: (e) => {
        const [W, H] = [open.width, open.height];
        let next;
        if (grab.fixed) next = extentToBox([...grab.fixed, ...e.coordinate], W, H);
        else {
          const [x0, y0, x1, y1] = grab.box;
          const dx = Math.min(W - x1, Math.max(-x0, e.coordinate[0] - grab.from[0]));
          const dy = Math.min(H - y1, Math.max(-y0, e.coordinate[1] - grab.from[1]));
          next = extentToBox([x0 + dx, y0 + dy, x1 + dx, y1 + dy], W, H);
        }
        if (next.w < 0.005 || next.h < 0.005) return;
        Object.assign(draft, next);
        dirty = true;
        $('save').disabled = false;
        renderBoxes();
      },
      handleUpEvent: () => { grab = null; return false; },
    });
  }
}

const FT_PER_M = 3.28084;
function openPhoto(p) {
  if (p === open || !mayLeave()) return;
  stopDrawing();
  photoMap?.setTarget(undefined);
  photoMap?.dispose();
  open = p;
  draft = null;
  dirty = false;
  history.replaceState(null, '', `#${p.id}`);
  $('photo').hidden = false;
  const { name, time } = nameWhen(p);
  $('name').textContent = name;
  $('meta').textContent = [time, p.heightM != null && `${Math.round(p.heightM * FT_PER_M)} ft above takeoff`, `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`].filter(Boolean).join(' · ');
  const extent = [0, 0, p.width, p.height];
  const projection = new Projection({ code: 'photo-pixels', units: 'pixels', extent });
  const image = (file) => new ImageLayer({ source: new Static({ url: `${DATA_BASE}/panoramas/${p.id}/${file}`, projection, imageExtent: extent }) });
  const full = image('full.jpg');
  full.setVisible(false);
  const view = new View({ projection, extent, constrainOnlyCenter: true, maxZoom: 8, showFullExtent: true });
  photoMap = new OlMap({ target: 'photo-view', layers: [image('phone.jpg'), full, new VectorLayer({ source: boxes, style: boxStyle })], view, controls: [] });
  photoMap.addInteraction(new BoxDrag());
  // The whole photo is refitted when the space for it changes (the form opening), unless the person
  // has zoomed or moved it.
  let touched = false;
  const viewport = photoMap.getViewport();
  for (const type of ['wheel', 'dblclick']) viewport.addEventListener(type, () => { touched = true; }, { passive: true });
  photoMap.on('pointerdrag', () => { if (!draw) touched = true; });
  const fit = () => { const size = photoMap?.getSize(); if (!touched && size?.every((n) => n > 0)) view.fit(extent, { size, padding: [8, 8, 8, 8] }); };
  fit();
  const thisMap = photoMap;
  photoMap.on('change:size', () => setTimeout(() => { if (photoMap === thisMap) fit(); }));
  // Zoomed in past the 2048-wide copy: the full-size photo loads on top.
  view.on('change:resolution', () => { if (view.getResolution() < p.width / 2048) full.setVisible(true); });
  photoMap.on('click', (e) => {
    if (draw) return;
    // The smallest box under the pointer, so one inside another can be picked.
    const hit = photoMap.getFeaturesAtPixel(e.pixel).sort((a, b) => a.getGeometry().getArea() - b.getGeometry().getArea())[0]?.get('issue');
    if (hit?.id) select(hit);
    else if (!hit && draft && mayLeave()) deselect();
  });
  note('');
  renderForm();
  renderList();
  map.updateSize();
  const at = fromLonLat([p.lon, p.lat]);
  const [x0, y0, x1, y1] = map.getView().calculateExtent(map.getSize());
  if (at[0] < x0 || at[0] > x1 || at[1] < y0 || at[1] > y1) map.getView().animate({ center: at, duration: 200 });
  document.querySelector('.ph-grid .on')?.scrollIntoView({ block: 'nearest' });
}
function closePhoto() {
  if (!mayLeave()) return;
  stopDrawing();
  photoMap?.setTarget(undefined);
  photoMap?.dispose();
  photoMap = open = draft = null;
  dirty = false;
  boxes.clear();
  $('photo').hidden = true;
  history.replaceState(null, '', location.pathname + location.search);
  renderList();
  map.updateSize();
}
const step = (by) => {
  if (!shown.length) return;
  const at = shown.indexOf(open);
  openPhoto(shown[at < 0 ? 0 : (at + by + shown.length) % shown.length]);
};
$('close').onclick = closePhoto;
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
document.addEventListener('keydown', (e) => {
  if (!open || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('textarea, input, select')) return;
  if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'Escape' && draw) $('mark').click();
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

renderList(true);
const asked = photos.find((p) => p.id === location.hash.slice(1));
if (asked) openPhoto(asked);
