// "Process photos": for staff, on the PC that will do the processing. Picks a folder of drone photos,
// takes the site's coordinate system and a control point file, and has each point clicked in the photos it
// shows in. Saves topflight-job.json beside the photos; processing/process.py does the rest. The photos
// are read on this computer only.
import proj4 from 'proj4';
import { DATA_BASE, loadSite } from './site.js';
import { esc } from './handover.js';
import { siteCrs } from './crs.js';
import { readControl } from './control.js';
import { fitShift, photoPose, photosShowing, project } from './photogeo.js';
import { JOB_FILE, SKIP_DIRS, makeJob, ready, restore } from './processjob.js';

const $ = (id) => document.getElementById(id);
const say = (id, html, kind = '') => { $(id).innerHTML = html ? `<p class="note ${kind}">${html}</p>` : ''; };
const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

let site;
try { site = await loadSite(); } catch { $('status').textContent = 'The site could not be loaded. You may need to sign in again.'; throw new Error('no site'); }
if (!site.manage) { $('status').textContent = 'Only signed-in staff can process photos for a site.'; throw new Error('not staff'); }
const code = DATA_BASE.split('/').at(-1);
const siteName = site.name ?? site.site ?? code.toUpperCase();
$('title').textContent = `Process photos · ${siteName}`;
document.title = `Process photos · ${siteName}`;
$('back').href = $('manage').href = `/manage/${code.toUpperCase()}`;
$('status').hidden = true;
$('all').hidden = false;

let folder = null; // the folder's handle, where the browser can write to it
let folderName = '';
let photos = []; // [{ path, file, pose }]
let crs = siteCrs(site) ? { ...siteCrs(site), code: site.crs?.split('+')[0], vDatum: /\+(\d+)$/.exec(site.crs ?? '') ? `EPSG:${/\+(\d+)$/.exec(site.crs)[1]}` : 'none' } : null;
let points = []; // [{ name, role, lon, lat, zRaw, marks: Map(path → { x, y }), skips: Set(path) }]
let shift = { up: 0, east: 0, north: 0 };
let now = null; // { point, list, i }

// ---------- 1. the photos
$('pick').onclick = async () => {
  if (!window.showDirectoryPicker) return $('dir').click();
  try {
    folder = await window.showDirectoryPicker({ id: 'photos', mode: 'readwrite' });
  } catch (e) {
    if (e.name !== 'AbortError') $('dir').click(); // not allowed here: the plain way still reads them
    return;
  }
  const files = [];
  const walk = async (dir, at) => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') { if (!SKIP_DIRS.includes(name) && !name.startsWith('.')) await walk(h, `${at}${name}/`); }
      else if (/\.jpe?g$/i.test(name)) files.push({ path: at + name, get: () => h.getFile() });
    }
  };
  say('photosSaid', 'Looking through the folder…');
  await walk(folder, '');
  let job = null;
  try { job = JSON.parse(await (await (await folder.getFileHandle(JOB_FILE)).getFile()).text()); } catch {} // none yet
  await openPhotos(folder.name, files, job);
};
$('dir').onchange = async () => {
  const all = [...$('dir').files].map((f) => ({ f, path: f.webkitRelativePath.split('/').slice(1).join('/') || f.name }))
    .filter(({ path }) => !path.split('/').some((d) => SKIP_DIRS.includes(d) || d.startsWith('.')));
  const saved = all.find(({ path }) => path === JOB_FILE);
  let job = null;
  try { job = saved ? JSON.parse(await saved.f.text()) : null; } catch {} // a damaged one: start again
  folder = null;
  await openPhotos($('dir').files[0]?.webkitRelativePath.split('/')[0] ?? 'photos', all.filter(({ f }) => /\.jpe?g$/i.test(f.name)).map(({ f, path }) => ({ path, get: async () => f })), job);
};

async function openPhotos(name, files, job) {
  folderName = name;
  photos = []; points = []; now = null;
  let done = 0, lost = 0;
  const queue = files.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  const next = async () => {
    for (let q; (q = queue.shift());) {
      try {
        const file = await q.get(), pose = photoPose(await file.slice(0, 131072).arrayBuffer());
        if (pose && pose.width) photos.push({ path: q.path, file, pose }); else lost++;
      } catch { lost++; }
      if (++done % 50 === 0) say('photosSaid', `Reading where each photo was taken… ${done.toLocaleString('en-US')}`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, next));
  photos.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  if (photos.length < 5) { say('photosSaid', 'This folder has fewer than 5 JPG photos with a GPS position in them. Pick the folder with the original photos from the drone.', 'bad'); refresh(); return; }
  const rtk = photos.filter((p) => p.pose.rtk).length;
  say('photosSaid', `${many(photos.length, 'photo')} in <b>${esc(folderName)}</b>${date() ? `, taken ${date()}` : ''}. ${rtk === photos.length ? 'All have an RTK fix.' : rtk ? `<b>${many(photos.length - rtk, 'photo')} without an RTK fix.</b>` : 'No RTK fix, so control points matter more.'}${lost ? ` ${many(lost, 'file')} left out: no GPS position. Move ${lost === 1 ? 'it' : 'them'} out of this folder.` : ''}`, lost ? '' : 'good');
  await showCrs(job);
  const back = restore(job ?? stored(), new Set(photos.map((p) => p.path)));
  if (back) { points = back; $('quality').value = job?.quality ?? 'standard'; fit(); say('gcpSaid', `Picked up where you left off: ${many(points.length, 'point')}.`, 'good'); }
  refresh();
}
const date = () => photos.map((p) => p.pose.takenAt).filter(Boolean).sort()[0]?.slice(0, 10) ?? '';

// Marks are also kept in this browser, in case the page is closed before saving.
const key = () => `process ${code} ${folderName}`;
const stored = () => { try { return JSON.parse(localStorage.getItem(key())); } catch { return null; } };
const keep = () => { try { localStorage.setItem(key(), JSON.stringify(build())); } catch {} }; // full or blocked: saving still works

// ---------- 2. the coordinate system
async function showCrs(job) {
  if (siteCrs(site)) {
    $('crs').innerHTML = `<p><b>${esc(crs.name)}</b> (${esc(crs.code ?? '')}), from this site's flights.</p><p class="dim">Heights: ${esc(crs.vName || 'no named height system')}, in ${crs.vToFt === 1 ? 'feet' : 'meters'}.</p>`;
    return;
  }
  const { SYSTEMS } = await import('./crslist.js');
  const lon = photos[photos.length >> 1].pose.lon, lat = photos[photos.length >> 1].pose.lat;
  const here = (s) => s[4][0] <= lon && lon <= s[4][2] && s[4][1] <= lat && lat <= s[4][3];
  const near = SYSTEMS.filter(here).sort((a, b) => (a[2] === 'm') - (b[2] === 'm'));
  if (!near.length) { crs = null; $('crs').innerHTML = '<p class="note bad">These photos are outside the United States systems this page knows. Tell Claude which system you need.</p>'; return; }
  $('crs').innerHTML = `<p class="dim">This site has none yet. Its first flight sets it for good, so pick the one your survey uses.</p>
    <label>NAD83(2011) <select id="system">${near.map((s) => `<option value="${s[1]}">${esc(s[0])} · EPSG:${s[1]}</option>`).join('')}</select></label>`;
  const use = () => {
    const s = SYSTEMS.find((x) => x[1] === $('system').value);
    crs = { ...siteCrs({ crs: `EPSG:${s[1]}`, proj4: s[3], units: s[2], crsName: `NAD83(2011) / ${s[0]}` }), code: `EPSG:${s[1]}`, vDatum: 'none' };
  };
  const was = job?.crs?.code?.replace('EPSG:', '');
  if (near.some((s) => s[1] === was)) $('system').value = was;
  use();
  $('system').onchange = () => { use(); if (points.length) { points = []; now = null; say('gcpSaid', 'The system changed. Open the control point file again.'); } refresh(); };
}

// ---------- 3. the control points
$('gcp').onclick = () => $('gcpFile').click();
$('gcpFile').onchange = async () => {
  const file = $('gcpFile').files[0];
  $('gcpFile').value = '';
  if (!file) return;
  try {
    const lon = photos.map((p) => p.pose.lon), lat = photos.map((p) => p.pose.lat);
    const proj = proj4(crs.proj4);
    const read = readControl(await file.text(), { toLonLat: (c) => proj.inverse(c), siteBox: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], crs });
    const flat = read.points.filter((p) => p.z === null).length;
    const used = read.points.filter((p) => p.z !== null);
    if (!used.length) throw new Error('None of the points has an elevation.');
    if (used.length > 500) throw new Error('It has more than 500 points. Save only the control points and try again.');
    const old = new Map(points.map((p) => [p.name, p]));
    // Latitudes and longitudes come without a height unit: ask.
    $('zUnit').hidden = used[0].zUnit !== '';
    const unit = used[0].zUnit || (crs.vToFt === 1 ? 'ft' : 'm');
    $('zu').value = unit;
    points = used.map((p) => ({ name: p.name, role: p.role ?? 'gcp', lon: p.lon, lat: p.lat, zRaw: p.z, unit, marks: old.get(p.name)?.marks ?? new Map(), skips: old.get(p.name)?.skips ?? new Set() }));
    say('gcpSaid', [`${many(points.length, 'point')} read.`, ...read.notes, flat ? `${many(flat, 'point')} without an elevation left out.` : ''].filter(Boolean).map(esc).join(' '), read.notes.length || flat ? '' : 'good');
    now = null;
    fit(); refresh(); keep();
  } catch (e) { say('gcpSaid', esc(e.message), 'bad'); }
};
$('zu').onchange = () => { for (const p of points) p.unit = $('zu').value; fit(); refresh(); keep(); };
const FT = () => (crs.unit === 'ft' ? 0.3048 : 1200 / 3937);
const meters = (p) => ({ lon: p.lon, lat: p.lat, z: p.zRaw * (p.unit === 'm' ? 1 : FT()) });
function fit() {
  const marks = points.flatMap((p) => [...p.marks].map(([path, m]) => ({ pose: photos.find((x) => x.path === path)?.pose, point: meters(p), x: m.x, y: m.y }))).filter((m) => m.pose);
  shift = fitShift(photos.map((p) => p.pose), points.map(meters), marks);
}

function refresh() {
  $('gcp').disabled = !photos.length || !crs;
  $('points').innerHTML = points.length ? `<table><thead><tr><th>Point</th><th>Use as</th><th>Marked</th><th></th></tr></thead><tbody>${points.map((p, i) => `<tr class="${now?.point === p ? 'on' : ''}"><td>${esc(p.name)}</td>
    <td><select data-role="${i}" aria-label="Use ${esc(p.name)} as"><option value="gcp">GCP</option><option value="check"${p.role === 'check' ? ' selected' : ''}>Checkpoint</option></select></td>
    <td class="n ${p.marks.size >= 5 ? 'ok' : ''}">${p.marks.size} of 5${p.marks.size >= 5 ? ' ✓' : ''}</td><td><button type="button" class="quiet" data-mark="${i}">Mark</button></td></tr>`).join('')}</tbody></table>` : '';
  for (const s of document.querySelectorAll('[data-role]')) s.onchange = () => { points[s.dataset.role].role = s.value; refresh(); keep(); };
  for (const b of document.querySelectorAll('[data-mark]')) b.onclick = () => start(points[b.dataset.mark]);
  const r = ready(photos.length, crs, points);
  $('save').disabled = !r.ok;
  say('saveSaid', r.say && photos.length ? esc(r.say) : '', r.kind);
}

// ---------- marking
function start(point) {
  const list = photosShowing(photos, meters(point), shift).map((x) => x.ph);
  for (const path of point.marks.keys()) { const ph = photos.find((p) => p.path === path); if (ph && !list.includes(ph)) list.push(ph); }
  now = { point, list, i: 0 };
  if (!list.length) { ask(`<span>No photo seems to show <b>${esc(point.name)}</b>. Check its coordinates.</span>`); strip(); paint(); refresh(); return; }
  const first = list.findIndex((p) => !point.marks.has(p.path) && !point.skips.has(p.path));
  show(Math.max(0, first));
  refresh();
}
const ask = (html) => { $('ask').innerHTML = html; };
function asking() {
  const { point, list, i } = now, ph = list[i], n = point.marks.size;
  const last = n >= 5 || !list.some((p) => !point.marks.has(p.path) && !point.skips.has(p.path));
  const k = points.indexOf(point), after = [...points.slice(k + 1), ...points.slice(0, k)].find((p) => p.marks.size < 5);
  ask(`<span>${point.marks.has(ph.path) ? `<b>${esc(point.name)}</b> is marked here. Click again to move it.` : `Click the middle of <b>${esc(point.name)}</b>. It should be near the orange circle.`}<br><small class="dim">${esc(ph.path)} · ${n} of 5 photos marked · scroll to zoom, drag to move</small></span>
    ${point.marks.has(ph.path) ? '<button type="button" class="quiet" id="unmark">Remove mark</button>' : '<button type="button" class="quiet" id="skip">Can’t see it</button>'}
    <button type="button" id="next">${last && after ? `Next point: ${esc(after.name)}` : last && n >= 5 ? 'Another photo' : 'Next photo'}</button>`);
  $('next').onclick = () => (last && after ? start(after) : step());
  if ($('skip')) $('skip').onclick = () => { point.skips.add(ph.path); keep(); step(); };
  if ($('unmark')) $('unmark').onclick = () => { point.marks.delete(ph.path); changed(); };
}
function step() {
  const { point, list, i } = now;
  for (let k = 1; k <= list.length; k++) {
    const j = (i + k) % list.length;
    if (!point.marks.has(list[j].path) && !point.skips.has(list[j].path)) return show(j);
  }
  show((i + 1) % list.length);
}
function changed() { fit(); keep(); refresh(); asking(); strip(); paint(); }
function strip() {
  $('strip').innerHTML = (now?.list ?? []).map((p, i) => `<button type="button" data-i="${i}" class="${[now.point.marks.has(p.path) && 'done', now.point.skips.has(p.path) && 'skip', i === now.i && 'on'].filter(Boolean).join(' ')}">${now.point.marks.has(p.path) ? '✓ ' : ''}${esc(p.path.split('/').at(-1))}</button>`).join('');
  for (const b of $('strip').children) b.onclick = () => show(Number(b.dataset.i));
}

const canvas = $('photo'), view = { k: 1, x: 0, y: 0 }; // k: screen pixels per photo pixel; x, y: the photo pixel in the middle
let image = null, showing = 0;
async function show(i) {
  const mine = ++showing;
  now.i = i;
  const ph = now.list[i];
  image?.close(); image = null;
  asking(); strip(); paint();
  const at = now.point.marks.get(ph.path) ?? project(ph.pose, meters(now.point), shift) ?? { x: ph.pose.width / 2, y: ph.pose.height / 2 };
  Object.assign(view, { k: 1.5, x: at.x, y: at.y });
  try {
    // As stored, without turning it by its header: the engine counts pixels the same way.
    const bitmap = await createImageBitmap(ph.file, { imageOrientation: 'none' });
    if (mine !== showing) return bitmap.close();
    image = bitmap;
  } catch { if (mine === showing) ask(`<span>${esc(ph.path)} can’t be opened.</span><button type="button" id="next">Next photo</button>`); $('next').onclick = step; return; }
  $('zoom').hidden = false;
  paint();
}
function paint() {
  const w = canvas.clientWidth, h = canvas.clientHeight, d = devicePixelRatio || 1;
  canvas.width = w * d; canvas.height = h * d;
  const g = canvas.getContext('2d');
  g.scale(d, d);
  if (!image) { if (now?.list.length) { g.fillStyle = '#fff'; g.font = '16px system-ui'; g.fillText('Opening the photo…', 20, 30); } return; }
  const sx = (x) => (x - view.x) * view.k + w / 2, sy = (y) => (y - view.y) * view.k + h / 2;
  g.imageSmoothingEnabled = view.k < 2;
  g.drawImage(image, sx(0), sy(0), image.width * view.k, image.height * view.k);
  const ph = now.list[now.i], m = now.point.marks.get(ph.path);
  const ring = (x, y, r, color) => { for (const [lw, c] of [[5, 'rgba(0,0,0,.6)'], [2.5, color]]) { g.lineWidth = lw; g.strokeStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); } };
  if (m) {
    const x = sx(m.x), y = sy(m.y);
    ring(x, y, 16, '#3ddc5b');
    for (const [lw, c] of [[3, 'rgba(0,0,0,.6)'], [1.2, '#3ddc5b']]) { g.lineWidth = lw; g.strokeStyle = c; g.beginPath(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + a * 3, y + b * 3); g.lineTo(x + a * 26, y + b * 26); } g.stroke(); }
  } else {
    const q = project(ph.pose, meters(now.point), shift);
    if (q) ring(sx(q.x), sy(q.y), Math.max(40, 90 * view.k), '#ff8c1a');
  }
}
new ResizeObserver(paint).observe($('view'));
const toPhoto = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - r.width / 2) / view.k + view.x, y: (e.clientY - r.top - r.height / 2) / view.k + view.y }; };
function zoom(by, at = { x: view.x, y: view.y }) {
  const k = Math.min(12, Math.max(0.08, view.k * by)), t = view.k / k;
  view.x = at.x - (at.x - view.x) * t; view.y = at.y - (at.y - view.y) * t; view.k = k;
  paint();
}
canvas.addEventListener('wheel', (e) => { if (!image) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), toPhoto(e)); }, { passive: false });
for (const b of document.querySelectorAll('[data-z]')) b.onclick = () => zoom(Number(b.dataset.z));
let drag = null;
canvas.onpointerdown = (e) => { if (!image || e.button) return; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; canvas.setPointerCapture(e.pointerId); };
canvas.onpointermove = (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
  if (drag.moved) { view.x = drag.vx - (e.clientX - drag.x) / view.k; view.y = drag.vy - (e.clientY - drag.y) / view.k; paint(); }
};
canvas.onpointercancel = () => { drag = null; };
canvas.onpointerup = (e) => {
  const was = drag; drag = null;
  if (!was || was.moved || !image) return;
  const p = toPhoto(e);
  if (p.x < 0 || p.y < 0 || p.x > image.width || p.y > image.height) return;
  const ph = now.list[now.i];
  now.point.marks.set(ph.path, p);
  now.point.skips.delete(ph.path);
  changed();
};
canvas.onkeydown = (e) => {
  if (!image) return;
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const m = now.point.marks.get(now.list[now.i].path);
  if (arrow && m) { m.x += arrow[0] * 0.5; m.y += arrow[1] * 0.5; keep(); paint(); } // nudges the mark
  else if (arrow) { view.x += (arrow[0] * 60) / view.k; view.y += (arrow[1] * 60) / view.k; paint(); }
  else if (e.key === '+' || e.key === '=') zoom(1.5);
  else if (e.key === '-') zoom(0.667);
  else if (e.key === 'Enter') $('next')?.click();
  else return;
  e.preventDefault();
};

// ---------- 4. saving
const build = () => makeJob({ code: code.toUpperCase(), siteName, date: date(), crs, photos, points, quality: $('quality').value, ftToM: FT(), forward: (c) => proj4(crs.proj4).forward(c) });
$('quality').onchange = keep;
$('save').onclick = async () => {
  const text = JSON.stringify(build(), null, 1);
  try {
    if (folder) {
      const w = await (await folder.getFileHandle(JOB_FILE, { create: true })).createWritable();
      await w.write(text); await w.close();
      say('saveSaid', `Saved in <b>${esc(folderName)}</b>. Now process it on the PC (step 5).`, 'good');
      return;
    }
  } catch {} // no permission to write there: download it instead
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = JOB_FILE; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  say('saveSaid', `Downloaded <b>${JOB_FILE}</b>. Move it from Downloads into <b>${esc(folderName)}</b>, beside the photos, then process it on the PC (step 5).`, 'good');
};
