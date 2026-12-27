import { Color, Vector3, Plane, MOUSE, TOUCH } from 'three';
import { MAX_TILT, setupNav3d, setupNavHelp } from './nav.js';
import { setupCamera, wholeView } from './camera.js';
import { addTerrain, surfaceThreshold } from './terrain.js';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import Instance from '@giro3d/giro3d/core/Instance.js';
import CoordinateSystem from '@giro3d/giro3d/core/geographic/CoordinateSystem.js';
import Coordinates from '@giro3d/giro3d/core/geographic/Coordinates.js';
import PointCloud from '@giro3d/giro3d/entities/PointCloud.js';
import COPCSource from '@giro3d/giro3d/sources/COPCSource.js';
import ColorMap from '@giro3d/giro3d/core/ColorMap.js';
import Tiles3D from '@giro3d/giro3d/entities/Tiles3D.js';
import { sizeMeshCache } from './meshcache.js';
import { setLazPerfPath } from '@giro3d/giro3d/sources/las/config.js';
import { decoderPaths } from './decoders.js';
import { loadSite, hideVolumeTool, flightFile, renderTimeline, decorateHeader, setupSidebar, renderHandoverPanel, watchFlightUpdates, DATA_BASE } from './site.js';
import { parseView, viewHash, makeSwipe, setupComparePanel } from './compare.js';
import { siteCrs, footerText, NO_SYSTEM } from './crs.js';
import { NO_FLIGHTS, withFlightVersion } from './flightfiles.js';
import { setupMeasure3d } from './measure3d.js';
import { canShowGround, classesOf, CLASS_NAMES, cloudFilters, colorChoices, GRAY_STOPS, heightRange, HEIGHT_STOPS, isLidar, rampColors } from './cloudcolors.js';
import { threeDButton, threeDNote, DETAIL_KEY, detailLevel, detailThreshold } from './threed.js';

const $ = (id) => document.getElementById(id);
const status = (m) => { $('status').textContent = m; };

const site = await loadSite();
if (!site.flights.length) {
  status(NO_FLIGHTS);
  $('flight').textContent = '';
  $('site-name').textContent = site.name ?? site.site;
  decorateHeader(site);
  document.title = `${site.name ?? site.site} · Top Flight Aerial`;
  // A module can't return early: wait forever so nothing below runs (and nothing is logged).
  await new Promise(() => {});
}
// The site's own coordinate system (from site.json). Without one nothing can be placed or measured.
const siteDef = siteCrs(site);
if (!siteDef) {
  status(NO_SYSTEM);
  $('flight').textContent = '';
  $('site-name').textContent = site.name ?? site.site;
  decorateHeader(site);
  document.title = `${site.name ?? site.site} · Top Flight Aerial`;
  await new Promise(() => {});
}
watchFlightUpdates(site);
const view = parseView(site);
// One flight, or two in compare (flight 1 left/top, flight 2 right/bottom of the divider).
const flights = view.compare ? [view.a, view.b] : [view.flight];
const has = (f, layer) => (f.layers ?? []).includes(layer);
// Compare shows surfaces and point clouds only. One textured mesh can take 1.5 GB or more of the browser's
// memory (meshcache.js); two at once would stall on their coarsest tiles or close the tab.
const showsMesh = (f) => has(f, 'mesh') && !view.compare;

$('flight').textContent = view.compare ? `${view.a.date}  ⇄  ${view.b.date}` : view.flight.date;
$('site-name').textContent = site.name ?? site.site;
decorateHeader(site);
document.title = `${site.name ?? site.site} · Top Flight Aerial`;
$('to-2d').href = `./map.html${location.search}${viewHash(view)}`;
// Giro3D entities are heavy to swap in place; a date or compare change reloads the page on the new hash.
const go = (v) => { location.hash = viewHash(v).slice(1); location.reload(); };
window.addEventListener('hashchange', () => location.reload()); // back/forward, edited URL
$('timeline').hidden = view.compare;
if (!view.compare) renderTimeline($('timeline'), site, view.flight, (f) => go({ compare: false, flight: f }));
setupComparePanel($('compare'), site, view, go);
hideVolumeTool(site, view.compare);
if (!$('compare').hidden && site.flights.some((f) => has(f, 'mesh'))) {
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = 'The textured mesh is turned off while two dates are open.';
  $('compare').append(note);
}
renderHandoverPanel($('handover'), site, view.flight, view.compare);

// Scene CRS = the site CRS, so X/Y/Z are in the site's own units, like the point cloud.
const crs = CoordinateSystem.register(siteDef.key, siteDef.proj4);
$('crs-text').textContent = footerText(site).threeD;

const instance = new Instance({ target: 'view', crs, backgroundColor: '#14171c' });
setupSidebar(() => instance.notifyChange());

// --- Compare: one plane through the camera and the divider line on screen. Flight 1 keeps the side
// the plane's normal points to, flight 2 the other. Planes are shared objects, updated before each render.
const planes = flights.map(() => new Plane());
const clipFor = (i) => (view.compare ? [planes[i]] : null);
const swipe = makeSwipe($('view'), () => instance.notifyChange());
swipe.show(view.compare, view.compare ? view.split : undefined);
const tmpA = new Vector3(), tmpB = new Vector3(), tmpC = new Vector3();
instance.addEventListener('before-render', () => {
  if (!view.compare) return;
  const cam = instance.view.camera;
  cam.updateMatrixWorld();
  const p = 2 * swipe.pos - 1; // divider in NDC
  // Two points on the divider line, plus a point clearly on flight 1's side.
  const [a, b, one] = swipe.split === 'h'
    ? [[p, -1], [p, 1], [p - 0.5, 0]]
    : [[-1, -p], [1, -p], [0, -p + 0.5]];
  tmpA.set(a[0], a[1], 0.5).unproject(cam);
  tmpB.set(b[0], b[1], 0.5).unproject(cam);
  tmpC.set(one[0], one[1], 0.5).unproject(cam);
  planes[0].setFromCoplanarPoints(cam.position, tmpA, tmpB);
  if (planes[0].distanceToPoint(tmpC) < 0) planes[0].negate();
  planes[1].copy(planes[0]).negate();
});

// --- Per flight: point cloud and textured mesh.
// The decoders are served by this copy (decoders.js), not fetched from a public CDN.
const DECODERS = decoderPaths(location.href);
setLazPerfPath(DECODERS.lazPerf);
const t0 = performance.now();
let detail = 'normal';
try { detail = detailLevel(localStorage.getItem(DETAIL_KEY)); } catch {}
const withPoints = flights.filter((f) => has(f, 'pointcloud'));
// A date made from LiDAR opens on its points: they are the survey, the surface is worked out from them.
if (flights.every((f) => f.lidarMap && has(f, 'pointcloud'))) $('lyr-surface').checked = false;
else if (flights.every((f) => has(f, 'dsm') && has(f, 'ortho'))) $('lyr-pc').checked = false;
if (withPoints.length && withPoints.every(isLidar)) $('lyr-pc-name').textContent = 'LiDAR points';
const pointColors = colorChoices(withPoints);
let colorBy = pointColors[0].id;
/** Colors a set's cloud by the current choice. Heights: every cloud's, once it is loaded. */
function colorCloud(s) {
  const { cloud } = s;
  const has = (name) => cloud.getSupportedAttributes().some((a) => a.name === name);
  const name = { photo: 'Color', intensity: 'Intensity', class: 'Classification' }[colorBy];
  const attribute = name && has(name) ? name : 'Z';
  const map = (stops, [min, max]) => new ColorMap({ colors: rampColors(stops).map((c) => new Color().setRGB(...c, 'srgb')), min, max });
  if (attribute === 'Z') {
    const zOf = (o) => o.box && [o.box.min.z, o.box.max.z];
    cloud.setAttributeColorMap('Z', map(HEIGHT_STOPS, heightRange(withPoints, sets.filter((o) => o.cloud).map(zOf), siteDef.vToFt)));
  }
  if (attribute === 'Intensity') cloud.setAttributeColorMap('Intensity', map(GRAY_STOPS, s.f.cloud.intensity));
  cloud.setColoringMode('attribute');
  cloud.setActiveAttribute(attribute);
  instance.notifyChange(cloud);
}
const sets = flights.map((f, i) => {
  const set = { f, cloud: null, mesh: null, box: null, terrain: null };
  // The solid surface comes first where there is an elevation model; the points are then a click away.
  if (has(f, 'dsm') && has(f, 'ortho')) {
    set.surface = addTerrain({ instance, crs, siteDef, flight: f, flightFile, detail, visible: $('lyr-surface').checked, clippingPlanes: clipFor(i) })
      .then((t) => { t.map.visible = $('lyr-surface').checked; set.terrain = t; instance.notifyChange(t.map); return set; });
  }
  if (has(f, 'pointcloud')) {
    set.cloud = new PointCloud({ source: new COPCSource({ url: `${location.origin}${flightFile(f, 'pointcloud.copc.laz')}`, filters: cloudFilters(false) }) });
    set.cloud.pointSize = 2;
    set.cloud.visible = $('lyr-pc').checked;
    set.cloud.clippingPlanes = clipFor(i);
    set.ready = instance.add(set.cloud).then(() => {
      // Only once added: Giro3D's setter tells the instance, which a new cloud doesn't have yet.
      set.added = true;
      set.cloud.subdivisionThreshold = detailThreshold(detail);
      set.box = set.cloud.getBoundingBox();
      // The other date's heights may widen the range: color those already there again.
      sets.filter((s) => s.added).forEach(colorCloud);
      return set;
    });
  } else set.ready = Promise.resolve(set);
  if (showsMesh(f)) {
    // Obj2Tiles --local output: vertices are local to PIX4D's offset (ftUS), glTF Y-up.
    // The root URL stays plain (child tiles resolve against it); the plugin versions every
    // URL the tileset loads, root included, so a replaced flight isn't read from the cache.
    set.mesh = new Tiles3D({ url: `${location.origin}${DATA_BASE}/${f.dir}/mesh/tileset.json`, dracoDecoderPath: DECODERS.draco, ktx2DecoderPath: DECODERS.ktx2 });
    set.mesh.tiles.registerPlugin({ name: 'SITEFLYTE_FLIGHT_VERSION', preprocessURL: (url) => withFlightVersion(String(url), f) });
    set.mesh.visible = false;
    set.mesh.clippingPlanes = clipFor(i);
    instance.add(set.mesh).then(() => {
      // After add: Giro3D makes every mesh in the view share one cache.
      sizeMeshCache(set.mesh.tiles.lruCache);
      set.mesh.object3d.position.set(...f.meshOffset);
      set.mesh.object3d.rotation.x = -Math.PI / 2;
      set.mesh.object3d.updateMatrixWorld(true);
      instance.notifyChange(set.mesh);
    }).catch((e) => console.error('mesh', f.dir, e));
  }
  return set;
});

const label = (s) => (view.compare ? `[${sets.indexOf(s) + 1}] ${s.f.short ?? s.f.date}` : s.f.date);
const missing = (layer) => sets.filter((s) => !has(s.f, layer)).map(label);
const markLayer = (id, layer) => {
  const none = missing(layer);
  if (none.length === sets.length) { $(id).disabled = true; $(id).parentElement.append(' (not available)'); }
  else if (none.length) $(id).parentElement.append(` (not on ${none.join(', ')})`);
};
markLayer('lyr-surface', 'dsm');
markLayer('lyr-pc', 'pointcloud');
if (view.compare) { $('lyr-mesh').disabled = true; $('lyr-mesh').parentElement.append(' (off while comparing)'); }
else markLayer('lyr-mesh', 'mesh');

// Camera: frame the first surface or point cloud that loads.
let framed = false, home = null;
const named = (s, what) => `${label(s)}: ${what}`;
Promise.all(sets.map(async (s) => {
  const lines = [];
  if (s.surface) lines.push(await s.surface.then(() => named(s, '3D surface ready'), (e) => { console.error('surface', s.f.dir, e); return named(s, '3D surface failed to load. Reload the page to try again.'); }));
  if (s.cloud) lines.push(await s.ready.then(() => named(s, 'point cloud ready'), (e) => { console.error(e); return named(s, `point cloud failed: ${e?.message ?? e}`); }));
  const note = threeDNote(s.f);
  if (note) lines.push(named(s, note));
  return lines;
})).then((all) => { if (all.flat().length) status(all.flat().join('\n')); });
function frame(box, z, sizeText) {
  if (framed) return;
  framed = true;
  const cam = instance.view.camera;
  const host = $('view');
  home = () => wholeView(box, z, cam.fov, host.clientWidth / Math.max(1, host.clientHeight));
  const start = home();
  cam.position.fromArray(start.eye);
  cam.lookAt(...start.target);
  const controls = new MapControls(cam, instance.domElement);
  controls.target.fromArray(start.target);
  controls.enableDamping = true;
  controls.maxPolarAngle = MAX_TILT;
  controls.minDistance = 4 / siteDef.hToFt;
  const surfaceAt = (x, y) => measure.surfaceAt(x, y);
  // The surface under a spot; off its edge, or with points only, the lowest height there is.
  const lowest = Math.min(...sets.flatMap((s) => [s.terrain?.z?.[0], s.box?.min.z]).filter(Number.isFinite));
  const heightAt = (x, y) => {
    const heights = sets.filter((s) => s.terrain).flatMap((s) => s.terrain.map.getElevation({ coordinates: new Coordinates(crs, x, y) }).samples.sort((a, b) => a.resolution - b.resolution).slice(0, 1).map((h) => h.elevation));
    return heights.length ? Math.max(...heights) : null;
  };
  const groundAt = (x, y) => heightAt(x, y) ?? (Number.isFinite(lowest) ? lowest : null);
  const { pivot, bar, go, onGround } = setupCamera({ controls, camera: cam, instance, host, home, surfaceAt, groundAt, heightAt, perFoot: [1 / siteDef.hToFt, 1 / siteDef.vToFt], clearance: 5 / siteDef.vToFt,
    stopTools: () => document.querySelector('.tools [data-tool=none]').click(), idle: () => measure.idle() });
  setupNav3d({ controls, camera: cam, target: host, bar, go, goHome: () => go(home()), MOUSE, TOUCH, beforeTurn: pivot, onGround });
  instance.view.setControls(controls);
  instance.notifyChange(cam);
  $('info').textContent = sizeText;
}
const inFt = (v, k, d = 0) => (v * k).toFixed(d);
for (const s of sets) {
  s.surface?.then(() => {
    const { extent: [w, so, e, n], z } = s.terrain;
    frame([w, so, e, n], z ? (z[0] + z[1]) / 2 : 0, `Surface ${inFt(e - w, siteDef.hToFt)} × ${inFt(n - so, siteDef.hToFt)} ft`);
  }).catch(() => {});
  // A flight with a surface is framed by it; without one (or if it fails), by its points.
  s.ready.then(async () => {
    if (!s.box) return;
    await s.surface?.catch(() => {});
    const c = s.box.getCenter(new Vector3()), z = s.box.getSize(new Vector3());
    frame([s.box.min.x, s.box.min.y, s.box.max.x, s.box.max.y], c.z, `Box ${inFt(z.x, siteDef.hToFt)} × ${inFt(z.y, siteDef.hToFt)} × ${inFt(z.z, siteDef.vToFt, 1)} ft`);
  }).catch(() => {});
}
// A date whose 3D is still converting, or failed, says so rather than looking broken.
if (!sets.some((s) => s.cloud || s.surface || s.mesh)) {
  const why = (!view.compare && threeDNote(view.flight)) || 'This date has no elevation model (DSM), and the 3D view is made from it.';
  status(why);
  const box = $('no-3d');
  const add = (tag, props) => box.appendChild(Object.assign(document.createElement(tag), props));
  add('h2', { textContent: `No 3D view for ${flights.map((f) => f.date).join(' and ')}` });
  add('p', { textContent: site.manage && !threeDNote(view.flight ?? {}) ? `${why} To add it, upload the orthomosaic and the DSM together for this date on the Manage page. From Virtual Surveyor, those are the .Ii and .Ei files.` : why });
  add('a', { textContent: 'Back to the 2D map', href: $('to-2d').href });
  // The latest date that does have one.
  const other = site.flights.filter((f) => threeDButton(f).ready).at(-1);
  if (other) add('a', { className: 'second', textContent: `Open ${other.date} in 3D`, href: `./3d.html${location.search}#${other.dir}` });
  box.hidden = false;
}

const each = (fn) => sets.forEach((s) => fn(s));
$('lyr-surface').onchange = (e) => each((s) => { if (s.terrain) { s.terrain.map.visible = e.target.checked; instance.notifyChange(s.terrain.map); } });
$('lyr-pc').onchange = (e) => each((s) => { if (s.cloud) { s.cloud.visible = e.target.checked; instance.notifyChange(s.cloud); } });
$('lyr-mesh').onchange = (e) => each((s) => { if (s.mesh) { s.mesh.visible = e.target.checked; instance.notifyChange(s.mesh); } });
const showDetail = () => document.querySelectorAll('#pt-detail button').forEach((b) => b.classList.toggle('on', b.dataset.detail === detail));
showDetail();
document.querySelectorAll('#pt-detail button').forEach((b) => {
  b.onclick = () => {
    detail = detailLevel(b.dataset.detail);
    try { localStorage.setItem(DETAIL_KEY, detail); } catch {}
    showDetail();
    // A cloud still being added takes the new level when it is (set.ready above).
    each((s) => { if (s.cloud && s.added) s.cloud.subdivisionThreshold = detailThreshold(detail); if (s.terrain) { s.terrain.map.subdivisionThreshold = surfaceThreshold(detail); instance.notifyChange(s.terrain.map); } });
  };
});
$('pt-size').oninput = (e) => each((s) => { if (s.cloud) { s.cloud.pointSize = Number(e.target.value); instance.notifyChange(s.cloud); } });

// What the points are colored by, and ground only.
if (withPoints.length) {
  $('pt-colors').hidden = false;
  $('pt-color').replaceChildren(...pointColors.map((c) => new Option(c.name, c.id)));
  $('pt-ground-label').hidden = !canShowGround(withPoints);
  const legend = () => {
    const show = colorBy === 'class' ? classesOf(withPoints) : [];
    const cloud = sets.find((s) => s.added)?.cloud;
    $('pt-legend').replaceChildren(...(cloud ? show : []).map((c) => {
      const row = document.createElement('li'), dot = document.createElement('i');
      dot.style.background = `#${cloud.getAttributeClassifications('Classification')[c].color.getHexString()}`;
      row.append(dot, CLASS_NAMES[c] ?? `Class ${c}`);
      return row;
    }));
  };
  const added = () => sets.filter((s) => s.added);
  $('pt-color').onchange = (e) => { colorBy = e.target.value; added().forEach(colorCloud); legend(); };
  $('pt-ground').onchange = (e) => sets.forEach((s) => { if (s.cloud) { s.cloud.source.filters = cloudFilters(e.target.checked); instance.notifyChange(s.cloud); } });
}

let wasLoading = false;
setInterval(() => {
  const loading = sets.filter((s) => s.cloud?.visible && s.cloud.loading);
  if (!loading.length && wasLoading) $('info').textContent = '—';
  wasLoading = loading.length > 0;
  if (wasLoading) $('info').textContent = loading.map((s) => `${label(s)} ${(s.cloud.progress * 100).toFixed(0)}%`).join(' · ');
}, 500);

setupNavHelp(document.querySelector('.panel'), true);

// Measuring: picks on the point cloud. Saved markups are the same ones the 2D map shows.
const measure = setupMeasure3d({ instance, site, siteDef, view, sets, flightFile, dataBase: DATA_BASE, $ });

// KML and KMZ files over the surface; their code loads only when the site has one.
if (site.markups !== 'none') {
  fetch(`${DATA_BASE}/overlays`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then(async (body) => {
    const files = (body?.overlays ?? []).filter((o) => o.kind === 'kml' && o.ready !== false && o.drawing);
    if (!files.length) return;
    const { setupKml3d } = await import('./kml3d.js');
    const heightAt = (x, y) => {
      const found = sets.filter((s) => s.terrain).flatMap((s) => s.terrain.map.getElevation({ coordinates: new Coordinates(crs, x, y) }).samples.sort((a, b) => a.resolution - b.resolution).slice(0, 1).map((h) => h.elevation));
      return found.length ? Math.max(...found) : null;
    };
    await setupKml3d({ instance, sets, siteDef, dataBase: DATA_BASE, files, list: $('plan-list'), section: $('plans'), heightAt });
  }).catch((e) => console.error('KML files', e));
}

window.__g = { instance, sets, planes, swipe, view, measure };
