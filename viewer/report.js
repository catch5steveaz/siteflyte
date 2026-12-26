// The issue report: every issue marked on the site's photos, worst first, each with the whole photo
// and a close-up. Printable (Letter); "save as PDF" is the browser's own.
import { DATA_BASE, loadSite } from './site.js';
import { esc, contactHtml } from './handover.js';
import { orgName, contactOf } from './settings.js';
import { SEVERITY, closeUp, countBySeverity, nameWhen, worstFirst } from './issues.js';

const $ = (id) => document.getElementById(id);
$('back').href = `./photos.html${location.search}`;
$('print').onclick = () => window.print();
const say = (msg) => { $('sheet').textContent = msg; };
const get = async (what) => {
  const res = await fetch(`${DATA_BASE}/${what}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
};
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;

let site, photos, issues;
try {
  site = await loadSite();
  const [p, i] = await Promise.all([get('panoramas'), get('issues')]);
  photos = new Map(p.panoramas.map((x) => [x.id, x]));
  issues = i.issues.filter((x) => photos.has(x.photoId));
} catch {
  say('The report could not be loaded. This link may not show issues, or you may need to sign in again.');
  throw new Error('no report');
}
document.title = `${site.name ?? site.site} issue report · ${orgName(site)}`;
const days = [...new Set(issues.map((i) => photos.get(i.photoId).flightDir))].sort();
if (days.length > 1) {
  $('day').append(new Option('All dates', 'all'), ...days.map((d) => new Option(iso(d), d)));
  $('day').hidden = false;
}

const load = (src) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = src; });
/** Draws the part `c` (in full-photo pixels) of image `im` with the issue's box on it. */
function paint(canvas, im, photo, issue, c, maxSide) {
  const k = im.naturalWidth / photo.width; // full-photo pixels → this copy's
  const s = Math.min(maxSide / Math.max(c.w, c.h), k * 2);
  canvas.width = Math.max(1, Math.round(c.w * s));
  canvas.height = Math.max(1, Math.round(c.h * s));
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, c.x * k, c.y * k, c.w * k, c.h * k, 0, 0, canvas.width, canvas.height);
  const line = Math.max(2, Math.max(canvas.width, canvas.height) / 130);
  const r = [(issue.x * photo.width - c.x) * s, (issue.y * photo.height - c.y) * s, issue.w * photo.width * s, issue.h * photo.height * s];
  g.lineWidth = line * 2; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeRect(...r);
  g.lineWidth = line; g.strokeStyle = SEVERITY[issue.severity].color; g.strokeRect(...r);
}

let run = 0;
async function render() {
  const mine = ++run;
  $('print').disabled = true;
  const least = Number($('least').value), day = $('day').value || 'all';
  const list = worstFirst(issues.filter((i) => i.severity >= least && (day === 'all' || photos.get(i.photoId).flightDir === day)));
  const counts = countBySeverity(list);
  const taken = [...new Set(list.map((i) => photos.get(i.photoId).flightDir))].sort().map(iso);
  const made = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  $('sheet').innerHTML = `
    <header class="head"><img src="/brand-logo.png" alt="" /><div class="org">${esc(orgName(site))}</div>
      <h1>${esc(site.name ?? site.site)}: issue report</h1>
      <div class="sub">${list.length} issue${list.length === 1 ? '' : 's'} on ${new Set(list.map((i) => i.photoId)).size} photo${new Set(list.map((i) => i.photoId)).size === 1 ? '' : 's'}${least > 1 ? ` · severity ${least}${least < 5 ? ' and up' : ''} only` : ''}${taken.length ? ` · photos from ${taken.length > 1 ? `${taken[0]} to ${taken.at(-1)}` : taken[0]}` : ''} · report made ${made}</div></header>
    <div class="counts">${[5, 4, 3, 2, 1].map((n) => `<div style="border-top-color:${SEVERITY[n].color}"><b>${counts[n]}</b><span>${n} · ${SEVERITY[n].word}</span></div>`).join('')}</div>
    ${list.length ? '' : '<p>No issues to report.</p>'}
    ${list.map((i) => {
      const p = photos.get(i.photoId), { name, time } = nameWhen(p), s = SEVERITY[i.severity];
      const at = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;
      return `<section class="issue" data-id="${esc(i.id)}"><h2><span class="sev" style="background:${s.color};color:${s.ink}">${i.severity}</span>Issue ${i.n} · ${s.word}</h2>
        <p>${esc(i.description || 'No description.')}</p>
        <div class="pics"><figure><canvas></canvas><figcaption>Close-up</figcaption></figure><figure><canvas></canvas><figcaption>Whole photo</figcaption></figure></div>
        <div class="where">${esc([name, time].filter(Boolean).join(' · '))} · camera at <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}" target="_blank" rel="noopener">${at}</a></div></section>`;
    }).join('')}
    <footer class="foot">Severity runs from 1 (minor) to 5 (critical) and reflects what is visible in the photos. Coordinates are where the camera was, not the issue itself.${contactHtml(contactOf(site)) ? `<br>${contactHtml(contactOf(site))}` : ''}</footer>`;
  // One photo at a time: a drone photo is large once decoded.
  let failed = 0;
  for (const [n, i] of list.entries()) {
    if (mine !== run) return;
    $('busy').textContent = `Loading photos… ${n + 1} of ${list.length}`;
    const p = photos.get(i.photoId), files = `${DATA_BASE}/panoramas/${p.id}`;
    const [near, whole] = document.querySelector(`[data-id="${CSS.escape(i.id)}"]`).querySelectorAll('canvas');
    try {
      const small = await load(`${files}/phone.jpg`);
      const c = closeUp(i, p.width, p.height);
      paint(whole, small, p, i, { x: 0, y: 0, w: p.width, h: p.height }, 1000);
      // A small box would be a blur in the 2048-wide copy: its close-up comes from the full photo.
      const sharp = Math.max(c.w, c.h) * (small.naturalWidth / p.width) < 700 && p.width > 2048;
      paint(near, sharp ? await load(`${files}/full.jpg`) : small, p, i, c, 1000);
    } catch { failed++; }
  }
  if (mine !== run) return;
  $('busy').textContent = failed ? `${failed} photo${failed === 1 ? '' : 's'} did not load. Reload the page before printing.` : '';
  $('print').disabled = false;
}
$('least').onchange = $('day').onchange = render;
render();
