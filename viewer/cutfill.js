// Cut / fill between two dates: how much material left (or came into) the whole site or one area.
// The surfaces are read once (volume.js computeChange with a histogram); the "ignore small changes"
// and level-correction settings are then applied to the histogram, so changing them is instant.
// The math at the top has no DOM; setupCutFill is the panel, loaded only when it is opened.
import { computeChange, changeSums, HIST_BIN_FT, HIST_MAX_FT } from './volume.js';
import { fmt, datumCautionText } from './measure.js';
import { QUICK_MAX_PIXELS } from './measurerun.js';
import { flightWasUpdated, FLIGHT_UPDATED } from './flightfiles.js';

export { changeSums };

/** The rectangle both dates' surfaces cover, as a ring in the site CRS; null when they don't meet. */
export function sharedRing(a, b) {
  const box = (d) => { const L = d.levels[0]; return [d.ox, d.oy - L.height * L.ry, d.ox + L.width * L.rx, d.oy]; };
  const [p, q] = [box(a), box(b)];
  const x0 = Math.max(p[0], q[0]), y0 = Math.max(p[1], q[1]), x1 = Math.min(p[2], q[2]), y1 = Math.min(p[3], q[3]);
  return x1 > x0 && y1 > y0 ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] : null;
}

/**
 * The height difference most of the ground shows: { offsetFt, share }. When the two surveys agree it is
 * about 0; when one was set up higher or lower than the other, the untouched ground all reads that much.
 * `share` is the part of the compared ground within 0.25 ft of it.
 */
export function commonOffset({ n, ft }) {
  const total = n.reduce((s, v) => s + v, 0);
  if (!total) return { offsetFt: 0, share: 0 };
  let run = 0, best = -1, at = 0; // a 0.2 ft wide window, slid along
  for (let i = 0; i < 10; i++) run += n[i];
  for (let i = 0; i < n.length; i++) {
    run += (n[i + 10] ?? 0) - (n[i - 11] ?? 0);
    if (run > best) { best = run; at = i; }
  }
  let c = 0, sum = 0; // the average of what lies close to the peak
  for (let i = Math.max(0, at - 25); i <= Math.min(n.length - 1, at + 25); i++) { c += n[i]; sum += ft[i]; }
  return { offsetFt: Math.round((100 * sum) / c) / 100, share: c / total };
}

/** The map's color range (one of its choices) that suits these changes: most of what moved fits in it. */
export function colorRange({ n }, { minFt, offsetFt }, choices = [1, 2, 5, 10, 20]) {
  const mags = [];
  let total = 0;
  for (let i = 0; i < n.length; i++) {
    if (!n[i]) continue;
    const d = Math.abs((i + 0.5) * HIST_BIN_FT - HIST_MAX_FT - offsetFt);
    if (d >= minFt && d >= HIST_BIN_FT) { mags.push([d, n[i]]); total += n[i]; }
  }
  mags.sort((p, q) => p[0] - q[0]);
  let s = 0;
  for (const [d, c] of mags) { s += c; if (s >= 0.95 * total) return choices.find((r) => r >= d) ?? choices.at(-1); }
  return choices[2];
}

/** Trucks and tons for a volume measured in place (yd³). Loose volume = in place × (1 + swell). */
export function hauling(yd3, { swell, truck, tons }) {
  const v = Math.abs(yd3), loose = v * (1 + Math.max(0, swell || 0) / 100);
  return { looseYd3: loose, loads: truck > 0 ? Math.ceil(loose / truck - 1e-9) : null, tons: tons > 0 ? v * tons : null };
}

const day = (f) => f.date;
const whole = (x) => fmt(Math.abs(x), 0);

/** The result as text, for the clipboard. */
export function summaryText({ siteName, area, a, b, sums, minFt, offsetFt, haul, caution }) {
  const net = sums.netYd3;
  return [
    `Cut / fill: ${siteName}, ${area}`,
    `${day(a)} to ${day(b)}, ${fmt(sums.areaFt2 / 43560, 2)} acres compared`,
    `Cut (removed): ${whole(sums.cutYd3)} yd³`,
    `Fill (added): ${whole(sums.fillYd3)} yd³`,
    `Net: ${whole(net)} yd³ ${net <= 0 ? 'removed' : 'added'}`,
    `Estimate: ${whole(haul.looseYd3)} loose yd³${haul.loads === null ? '' : `, ${fmt(haul.loads, 0)} truckloads`}${haul.tons === null ? '' : `, ${whole(haul.tons)} tons`}`,
    minFt ? `Changes under ${minFt} ft are left out.` : '',
    offsetFt ? `The later survey was leveled by ${fmt(-offsetFt, 2)} ft to match the earlier one.` : '',
    caution,
  ].filter(Boolean).join('\n');
}

const HAUL_KEY = 'portal-cutfill-haul';
const HAUL = { swell: 25, truck: 18, tons: 1.5 }; // starting values: common earth, an end-dump trailer

/**
 * The panel. `host`: { siteName, getDsm(flight), areas() → [{ id, name, ring }], drawArea(), outline(ring|null),
 * paint({ minFt, offsetFt, scale? }), swap(), close() }. Returns { show(a, b), hide(), drawn(ring), refresh() }.
 */
export function setupCutFill(el, host) {
  let haul = { ...HAUL };
  try { Object.assign(haul, JSON.parse(localStorage.getItem(HAUL_KEY) ?? '{}')); } catch {}
  el.innerHTML = `
    <h2>Cut / fill</h2>
    <p class="cf-dates"></p>
    <p class="cf-back" hidden>Date 1 is the later flight, so cut and fill read backwards. <button type="button" class="cf-swap">Swap dates</button></p>
    <label>Area <select class="cf-area"></select></label>
    <button type="button" class="cf-draw" hidden>Draw a new area</button>
    <label>Ignore changes under <select class="cf-min">
      <option value="0">nothing (count it all)</option><option value="0.1">0.1 ft</option><option value="0.25" selected>0.25 ft</option>
      <option value="0.5">0.5 ft</option><option value="1">1 ft</option></select></label>
    <div class="cf-level" hidden><p></p><label><input type="checkbox" class="cf-off" /> <span></span></label></div>
    <div class="cf-msg result" role="status"></div>
    <div class="cf-out" hidden>
      <div class="cf-net"><span></span><b></b></div>
      <dl><dt><i class="cut"></i>Cut (removed)</dt><dd class="cf-cut"></dd><dt><i class="fill"></i>Fill (added)</dt><dd class="cf-fill"></dd></dl>
      <p class="cf-caution"></p>
      <h3>Hauling estimate</h3>
      <div class="cf-haul"><label>Swell % <input type="number" data-k="swell" min="0" max="200" step="1" /></label>
        <label>Truck yd³ <input type="number" data-k="truck" min="0" step="1" /></label>
        <label>Tons / yd³ <input type="number" data-k="tons" min="0" step="0.05" /></label></div>
      <p class="cf-loads"></p>
      <p class="cf-note"></p>
      <button type="button" class="cf-copy">Copy results</button>
    </div>
    <button type="button" class="cf-close">Close cut / fill</button>`;
  const q = (s) => el.querySelector(s);
  let pair = null, area = 'site', ring = null, result = null, level = null, ctl = null, leveled = false, rescale = true;
  const wholeSite = new Map(); // `dir~dir` → the whole-site result, read once per pair

  const say = (t) => { q('.cf-msg').textContent = t; q('.cf-msg').hidden = !t; };
  const areaName = () => q('.cf-area').selectedOptions[0]?.textContent ?? 'whole site';
  function listAreas() {
    const saved = host.areas();
    if (area !== 'site' && area !== 'draw' && !saved.some((s) => s.id === area)) area = 'site';
    q('.cf-area').replaceChildren(new Option('Whole site', 'site'), new Option(ring ? 'The area I drew' : 'Draw an area…', 'draw'), ...saved.map((s) => new Option(s.name, s.id)));
    q('.cf-area').value = area;
    q('.cf-draw').hidden = area !== 'draw';
  }

  function render() {
    if (!result) { q('.cf-out').hidden = true; return; }
    const minFt = Number(q('.cf-min').value);
    const off = level && Math.abs(level.offsetFt) >= 0.05 && level.share >= 0.3 ? level : null;
    q('.cf-level').hidden = !off;
    if (off) {
      const up = off.offsetFt > 0;
      q('.cf-level p').textContent = `Check: about ${Math.round(100 * off.share)}% of the site reads ${fmt(Math.abs(off.offsetFt), 2)} ft ${up ? 'higher' : 'lower'} on date 2. If that ground was not worked, the two surveys are not level with each other.`;
      q('.cf-level span').textContent = `Take out the ${fmt(Math.abs(off.offsetFt), 2)} ft`;
    }
    q('.cf-off').checked = leveled;
    const offsetFt = off && leveled ? off.offsetFt : 0;
    const sums = changeSums(result.hist, { minFt, offsetFt, ft2PerPixel: result.comparedAreaFt2 / result.comparedPixels });
    const net = sums.netYd3, h = hauling(net, haul), out = net <= 0;
    const place = area === 'site' ? 'the site' : 'this area';
    q('.cf-net span').textContent = out ? `Net hauled out of ${place}` : `Net brought into ${place}`;
    q('.cf-net b').textContent = `${whole(net)} yd³`;
    q('.cf-net').classList.toggle('in', !out);
    q('.cf-cut').textContent = `${whole(sums.cutYd3)} yd³`;
    q('.cf-fill').textContent = `${whole(sums.fillYd3)} yd³`;
    const caution = datumCautionText(...pair);
    q('.cf-caution').textContent = caution;
    q('.cf-caution').hidden = !caution;
    q('.cf-loads').textContent = `${whole(h.looseYd3)} loose yd³${h.loads === null ? '' : ` · ${fmt(h.loads, 0)} truckloads`}${h.tons === null ? '' : ` · ${whole(h.tons)} tons`}`;
    const missing = 1 - result.comparedAreaFt2 / result.polygonAreaFt2;
    q('.cf-note').textContent = `${fmt(sums.areaFt2 / 43560, 2)} acres compared at ${fmt(result.resolutionFt, 2)} ft detail. ` +
      (area !== 'site' && missing > 0.01 ? `${Math.round(100 * missing)}% of the area is not covered by both dates and is not counted. ` : '') +
      `Each 0.1 ft of height error over all of it is about ${fmt((sums.areaFt2 * 0.1) / 27, 0)} yd³. ` +
      'Parked equipment, trees and buildings count too: draw an area to leave them out.';
    q('.cf-out').hidden = false;
    host.paint({ minFt, offsetFt, scale: rescale ? colorRange(result.hist, { minFt, offsetFt }) : undefined });
    rescale = false;
    q('.cf-copy').onclick = async () => {
      const text = summaryText({ siteName: host.siteName, area: areaName(), a: pair[0], b: pair[1], sums, minFt, offsetFt, haul: h, caution });
      let done = 'Copied';
      try { await navigator.clipboard.writeText(text); } catch { done = 'Copy was blocked by the browser'; }
      q('.cf-copy').textContent = done;
      setTimeout(() => { q('.cf-copy').textContent = 'Copy results'; }, 2000);
    };
  }

  async function run() {
    ctl?.abort();
    const mine = ctl = new AbortController(), { signal } = mine, [a, b] = pair, key = `${a.dir}~${b.dir}`;
    result = null; render();
    const picked = area === 'site' ? null : area === 'draw' ? ring : host.areas().find((s) => s.id === area)?.ring;
    host.outline(area === 'draw' ? ring : null);
    say('Reading both surfaces…');
    const read = (da, db, r) => computeChange(da, db, r, {
      hist: true, maxPixels: QUICK_MAX_PIXELS, signal,
      onProgress: (f) => { if (ctl === mine) say(`Comparing… ${Math.round(100 * f)}%`); },
    });
    try {
      const [da, db] = await Promise.all([host.getDsm(a), host.getDsm(b)]);
      let site = wholeSite.get(key);
      if (!site) {
        const all = sharedRing(da, db);
        if (!all) throw new Error('the two dates do not cover the same ground.');
        site = await read(da, db, all);
        wholeSite.set(key, site);
      }
      const r = picked ? await read(da, db, picked) : site;
      if (ctl !== mine || signal.aborted) return;
      level = commonOffset(site.hist);
      result = r;
      say('');
      render();
    } catch (e) {
      if (ctl !== mine || signal.aborted) return;
      say(flightWasUpdated() ? FLIGHT_UPDATED : `Cut / fill failed: ${e.message}`);
      console.error(e);
    }
  }

  const draw = () => { ctl?.abort(); result = null; render(); say('Click around the area on the map. Double-click to finish.'); host.drawArea(); };
  q('.cf-area').onfocus = listAreas;
  q('.cf-area').onchange = (e) => {
    area = e.target.value; rescale = true;
    q('.cf-draw').hidden = area !== 'draw';
    if (area === 'draw' && !ring) draw(); else run();
  };
  q('.cf-draw').onclick = draw;
  q('.cf-min').onchange = render;
  q('.cf-off').onchange = (e) => { leveled = e.target.checked; render(); };
  q('.cf-swap').onclick = () => host.swap();
  q('.cf-close').onclick = () => host.close();
  for (const i of el.querySelectorAll('[data-k]')) {
    i.value = haul[i.dataset.k] ?? '';
    i.oninput = () => {
      haul = { ...haul, [i.dataset.k]: i.value === '' ? null : Number(i.value) };
      try { localStorage.setItem(HAUL_KEY, JSON.stringify(haul)); } catch {}
      render();
    };
  }
  return {
    show(a, b) {
      const same = pair?.[0] === a && pair?.[1] === b && !el.hidden, opened = el.hidden;
      el.hidden = false;
      if (opened) el.scrollIntoView({ block: 'start' });
      if (same) return; // only the split direction changed
      pair = [a, b]; leveled = false; rescale = true;
      q('.cf-dates').textContent = `${day(a)} to ${day(b)}`;
      q('.cf-back').hidden = a.dir <= b.dir;
      if (area === 'draw' && !ring) area = 'site';
      listAreas();
      run();
    },
    hide() { ctl?.abort(); ctl = null; el.hidden = true; host.outline(null); },
    drawn(r) { ring = r; area = 'draw'; rescale = true; listAreas(); run(); },
  };
}
