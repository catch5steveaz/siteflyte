// The stockpile report: every saved Volume on the site, measured on the chosen flight, with its
// material, tons and value. Printable (Letter); "Save as PDF" is the browser's own.
import proj4 from 'proj4';
import { DATA_BASE, loadSite, flightFile } from './site.js';
import { esc, contactHtml } from './handover.js';
import { orgName, contactOf } from './settings.js';
import { siteCrs } from './crs.js';
import { createMeasureRunner } from './measurerun.js';
import { fmt, vertexZFt, heightsCaution } from './measure.js';
import { DEFAULT_LIST, materialOf, reportYd3, sameOutline, stockColor, byYard, worth, money, totals } from './stockpiles.js';
import { openOrtho, toMercator, frameOf, drawOutline, drawNumber, drawScale } from './orthopicture.js';

const $ = (id) => document.getElementById(id);
const say = (msg) => { $('sheet').textContent = msg; };
$('print').onclick = () => window.print();

let site, crs, list, volumes;
try {
  site = await loadSite();
  const res = await fetch(`${DATA_BASE}/markups`, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  const data = await res.json();
  list = data.materials ?? DEFAULT_LIST;
  volumes = data.markups.filter((m) => m.kind === 'Volume').sort((a, b) => a.n - b.n);
  crs = siteCrs(site);
} catch {
  say('The report could not be loaded. This link may not show measurements, or you may need to sign in again.');
  throw new Error('no report');
}
if (!site.flights.length || !crs) { say('This site has no flight to measure stockpiles on yet.'); throw new Error('nothing to measure'); }
const runner = createMeasureRunner({ crs, flightFile });
const proj = proj4(crs.proj4);
const wanted = location.hash.slice(1).split('~').at(-1);
$('day').append(...[...site.flights].reverse().map((f) => new Option(f.date, f.dir)));
$('day').value = site.flights.some((f) => f.dir === wanted) ? wanted : site.flights.at(-1).dir;

const left = new Set(); // taken out of this report with the × beside each
const measured = new Map(); // `dir id` → the volume on that flight, or an Error
const tint = (v) => stockColor(list, { ...v, saved: true }) || '#ffcc00';
const lonLat = (v) => v.geometry.coordinates[0].slice(0, -1);
const onlyOn = (f) => site.flights.filter((x) => x.date === f.date).length === 1; // a saved volume names its flight by date
const pileName = (v) => v.name || `Stockpile ${v.n}`;

async function measure(f, v) {
  const key = `${f.dir} ${v.id}`;
  if (!measured.has(key)) {
    const pts = lonLat(v).map((p) => { const [x, y] = proj.forward(p.slice(0, 2)); return p.length > 2 ? [x, y, p[2]] : [x, y]; });
    try { measured.set(key, (await runner.volumeMarkup(f, pts.map((p) => p.slice(0, 2)), vertexZFt(pts, crs), v.baseFt)).result); } catch (e) { measured.set(key, e instanceof Error ? e : new Error(String(e))); }
  }
  return measured.get(key);
}

const dash = '<span title="Not set">–</span>';
const cell = (v, show) => `<td class="n">${v === null ? dash : show(v)}</td>`;
const swatch = (color) => `<i class="sw" style="background:${esc(color)}"></i>`;

// What each pile was measured from.
const comparedTo = (p) => (Number.isFinite(p.v.baseFt) ? `${fmt(p.v.baseFt)} ft` : 'Surface');
function baseNote(piles) {
  const flat = piles.filter((p) => Number.isFinite(p.v.baseFt)).length;
  const surface = 'a surface stretched between the corners of its outline', level = 'the flat elevation given';
  return `Volumes are the material above ${!flat ? surface : flat === piles.length ? level : `${level}, or for "Surface" above ${surface}`}, measured on this flight's elevation model. Height is the highest point above that.`;
}
const facts = (rows) => `<dl>${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

let run = 0;
async function render() {
  const mine = ++run, f = site.flights.find((x) => x.dir === $('day').value);
  $('print').disabled = true;
  history.replaceState(null, '', `#${f.dir}`);
  $('back').href = `./map.html${location.search}#${f.dir}`;
  document.title = `${site.name ?? site.site} stockpiles ${f.date}`; // the PDF's file name
  const chosen = volumes.filter((v) => !left.has(v.id) && ($('which').value === 'all' || materialOf(list, v.material)));
  const piles = [], failed = [];
  for (const [i, v] of chosen.entries()) {
    $('busy').textContent = `Measuring… ${i + 1} of ${chosen.length}`;
    const r = await measure(f, v);
    if (mine !== run) return;
    if (r instanceof Error) failed.push({ v, why: r.message });
    else {
      const { yd3, changed } = reportYd3(v, onlyOn(f) ? f.date : null, r.cutYd3);
      // As shown, so that volume times price on the page is the value beside it.
      piles.push({ v, r, yd3: Math.round(yd3 * 10) / 10, changed, material: materialOf(list, v.material), part: r.outsideFootprint || r.nodataPixels > 0 });
    }
  }
  const t = totals(piles), priced = t.rows.filter((g) => g.value !== null).map((g) => g.material);
  // Cents when it is all by the yd³ (volume times price); tons are too rough for them.
  const yards = priced.length > 0 && priced.every(byYard), mixed = !yards && priced.some(byYard);
  const cash = (v) => esc(money(list.currency, v, yards ? 2 : 0));
  const priceHead = `<th class="n">Price${mixed ? '' : ` per ${yards ? 'yd³' : 'ton'}`}</th>`;
  const price = (m) => cell(m?.value ?? null, (x) => esc(money(list.currency, x, 2)) + (mixed ? `/${byYard(m) ? 'yd³' : 'ton'}` : ''));
  const tons = t.tons !== null, value = t.value !== null;
  const made = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const caution = heightsCaution([f]);
  const notes = [
    caution,
    ...sameOutline(piles.map((p) => p.v)).map(([a, b]) => `${a.n} · ${pileName(a)} and ${b.n} · ${pileName(b)} have the same outline, so that pile is counted twice. Leave one out with the × beside it.`),
    ...failed.map(({ v, why }) => `${pileName(v)} could not be measured on this flight and is not in the totals: ${why}`),
    ...piles.filter((p) => p.part).map((p) => `${pileName(p.v)} is only partly covered by this flight, so its volume is low.`),
    ...piles.filter((p) => p.changed !== undefined).map((p) => `${pileName(p.v)} measures ${fmt(p.yd3, 1)} yd³ now, not the ${fmt(p.changed, 1)} yd³ shown on the map. The flight may have been replaced since it was drawn.`),
    tons && t.noTons ? `The tons leave out ${t.noTons} stockpile${t.noTons === 1 ? '' : 's'} with no density set.` : '',
    value && t.noValue ? `The value leaves out ${t.noValue} stockpile${t.noValue === 1 ? '' : 's'} with no price set.` : '',
  ].filter(Boolean);
  $('sheet').innerHTML = `
    <header class="head"><img src="/brand-logo.png" alt="" /><div class="org">${esc(orgName(site))}</div>
      <h1>${esc(site.name ?? site.site)}: stockpile report</h1>
      <div class="sub">Flown ${esc(f.date)} · report made ${made}</div></header>
    ${piles.length ? `
    <div class="counts"><div><b>${t.count}</b><span>stockpile${t.count === 1 ? '' : 's'}</span></div><div><b>${fmt(t.yd3, 0)}</b><span>cubic yards</span></div>
      ${tons ? `<div><b>${fmt(t.tons, 0)}</b><span>tons</span></div>` : ''}${value ? `<div><b>${cash(t.value)}</b><span>value</span></div>` : ''}</div>
    <figure><canvas id="over"></canvas></figure>
    ${notes.map((n) => `<p class="warn">${esc(n)}</p>`).join('')}
    <h2>By material</h2>
    <table><thead><tr><th>Material</th><th class="n">Stockpiles</th><th class="n">Volume (yd³)</th>${tons ? '<th class="n">Tons per yd³</th><th class="n">Tons</th>' : ''}${value ? `${priceHead}<th class="n">Value</th>` : ''}</tr></thead>
      <tbody>${t.rows.map((g) => `<tr><td>${swatch(g.material?.color ?? list.undefinedColor)}${esc(g.material?.name ?? 'Undefined')}</td><td class="n">${g.count}</td><td class="n">${fmt(g.yd3, 1)}</td>
        ${tons ? cell(g.material?.density ?? null, (x) => fmt(x)) + cell(g.tons, (x) => fmt(x, 0)) : ''}${value ? price(g.material) + cell(g.value, cash) : ''}</tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="n">${t.count}</td><td class="n">${fmt(t.yd3, 1)}</td>${tons ? `<td></td><td class="n">${fmt(t.tons, 0)}</td>` : ''}${value ? `<td></td><td class="n">${cash(t.value)}</td>` : ''}</tr></tfoot></table>
    <h2>Stockpiles</h2>
    <table><thead><tr><th>No.</th><th>Stockpile</th><th>Material</th><th class="n">Footprint (ft²)</th><th class="n">Volume (yd³)</th>${tons ? '<th class="n">Tons</th>' : ''}${value ? `${priceHead}<th class="n">Value</th>` : ''}</tr></thead>
      <tbody>${piles.map((p) => { const w = worth(p.yd3, p.material); return `<tr><td>${p.v.n}</td><td>${esc(pileName(p.v))}<button type="button" class="drop" data-drop="${esc(p.v.id)}" title="Leave it out of this report" aria-label="Leave ${esc(pileName(p.v))} out of this report">×</button></td>
        <td>${swatch(tint(p.v))}${esc(p.material?.name ?? 'Undefined')}</td><td class="n">${fmt(p.r.polygonAreaFt2, 0)}</td><td class="n">${fmt(p.yd3, 1)}</td>${tons ? cell(w.tons, (x) => fmt(x, 0)) : ''}${value ? price(p.material) + cell(w.value, cash) : ''}</tr>`; }).join('')}</tbody>
      <tfoot><tr><td colspan="4">Total</td><td class="n">${fmt(t.yd3, 1)}</td>${tons ? `<td class="n">${fmt(t.tons, 0)}</td>` : ''}${value ? `<td></td><td class="n">${cash(t.value)}</td>` : ''}</tr></tfoot></table>
    ${$('pics').checked ? `<h2>Pictures</h2><div class="piles">${piles.map((p) => { const w = worth(p.yd3, p.material); return `<div class="pile" data-id="${esc(p.v.id)}"><h3>${p.v.n} · ${esc(pileName(p.v))}</h3><canvas></canvas>
      ${facts([
        ['Compare to', comparedTo(p)],
        ['Material', swatch(tint(p.v)) + esc(p.material?.name ?? 'Undefined')],
        ['Volume', `${fmt(p.yd3, 1)} yd³`],
        w.tons !== null && ['Density', `${fmt(p.material.density)} tons/yd³`],
        w.tons !== null && ['Tons', fmt(w.tons, 1)],
        w.value !== null && ['Price', `${esc(money(list.currency, p.material.value, 2))} per ${byYard(p.material) ? 'yd³' : 'ton'}`],
        w.value !== null && ['Value', cash(w.value)],
        ['2D area', `${fmt(p.r.polygonAreaFt2, 0)} ft²`],
        ['Height', `${fmt(p.r.heightFt, 1)} ft`],
      ])}${p.v.description ? `<p class="note">${esc(p.v.description)}</p>` : ''}</div>`; }).join('')}</div>` : ''}`
    : `<p>${volumes.length ? 'No stockpiles to report with these choices.' : 'No stockpiles yet. On the map, draw round each one with the Volume tool and pick its material.'}</p>${notes.map((n) => `<p class="warn">${esc(n)}</p>`).join('')}`}
    <footer class="foot">${esc(baseNote(piles))}${tons ? ' Tons are the volume times the density set for the material.' : ''}${yards ? ' Value is the volume times the price per cubic yard.' : ''}${contactHtml(contactOf(site)) ? `<br>${contactHtml(contactOf(site))}` : ''}</footer>`;
  for (const b of document.querySelectorAll('[data-drop]')) b.onclick = () => { left.add(b.dataset.drop); render(); };
  $('busy').textContent = '';
  if (piles.length) {
    try { await pictures(f, piles, () => mine === run); } catch (e) {
      if (mine !== run) return;
      console.warn(e);
      $('busy').textContent = 'The pictures could not be loaded.';
    }
  }
  if (mine !== run) return;
  if ($('busy').textContent.startsWith('Drawing')) $('busy').textContent = '';
  $('print').disabled = !piles.length;
}

async function pictures(f, piles, live) {
  $('busy').textContent = 'Drawing the pictures…';
  const draw = await openOrtho(new URL(flightFile(f, 'ortho.cog.tif'), location.href).href);
  const rings = new Map(piles.map((p) => [p.v.id, lonLat(p.v).map(toMercator)]));
  // Web mercator stretches lengths by 1 / cos(latitude).
  const stretch = 1 / Math.cos((lonLat(piles[0].v)[0][1] * Math.PI) / 180) * 0.3048;
  const paint = async (canvas, box, width, shown, numbers) => {
    const at = await draw(canvas, box, width);
    if (!live()) return;
    const g = canvas.getContext('2d');
    for (const p of shown) drawOutline(g, rings.get(p.v.id).map(at), tint(p.v), width / 320, numbers ? 0.28 : 0.12);
    if (numbers) for (const p of shown) drawNumber(g, rings.get(p.v.id).map(at), String(p.v.n), width / 62);
    drawScale(g, (width / (box[2] - box[0])) * stretch, numbers ? 1 : 1.8);
  };
  await paint($('over'), frameOf([...rings.values()].flat(), 1.65), 1500, piles, true);
  if (!$('pics').checked) return;
  for (const p of piles) {
    if (!live()) return;
    await paint(document.querySelector(`.pile[data-id="${CSS.escape(p.v.id)}"] canvas`), frameOf(rings.get(p.v.id), 1.5), 800, [p], false);
  }
}
$('day').onchange = $('which').onchange = $('pics').onchange = render;
render();
