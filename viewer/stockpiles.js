// Stockpiles: Volume markups labeled with a material from the company's list (the app's
// src/server/materials.ts). Color, wording and quantities, shared by 2D, 3D and the stockpile report.
// The top half is plain functions; the DOM helpers at the bottom are what 2D and 3D have in common.
import { fmt } from './measure.js';

export const DEFAULT_LIST = { currency: '$', undefinedColor: '#ffcc00', showFill: true, items: [] };

/** The material with this id, or null: never picked, deleted since, or another company's. */
export const materialOf = (list, id) => (id ? list.items.find((m) => m.id === id) ?? null : null);

/** A markup's color before the page's own default: the material's, else its own, else the "undefined" one. */
export function stockColor(list, { kind, material, color, saved }) {
  if (kind !== 'Volume') return color || '';
  return materialOf(list, material)?.color || color || (saved ? list.undefinedColor : '') || '';
}

/** "Volume · 12.3 yd³ cut" → "Gravel · 12.3 yd³ cut" once it has a material. */
export function stockLabel(list, { kind, material, label }) {
  const m = kind === 'Volume' ? materialOf(list, material) : null;
  return m ? String(label).replace(/^Volume/, () => m.name) : label;
}

/** The yd³ in a Volume's label (written by measurerun.js volumeMarkupLabel); NaN when there is none. */
export const labelYd3 = (label) => Number(/(-?[\d,]*\.?\d+) yd³/.exec(String(label))?.[1].replaceAll(',', '') ?? NaN);

/**
 * The volume to report for a saved one on the flight of `date`, given what it measures there now.
 * On the flight it was saved on, that is the number the map shows: saving rounds the corners, so
 * measuring again differs by a hair. `changed` is the map's number when it is well off (the flight was
 * replaced since), and then the new one counts.
 */
export function reportYd3({ label, detail }, date, now) {
  const map = labelYd3(label);
  if (!String(detail).startsWith(`Volume · ${date} — `) || !Number.isFinite(map)) return { yd3: now };
  return Math.abs(map - now) <= Math.max(15, 0.03 * now) ? { yd3: map } : { yd3: now, changed: map };
}

/** Priced by the cubic yard, so it needs no density. Otherwise by the ton. */
export const byYard = (m) => m?.per === 'yd';

/** Tons and worth (to the cent) of this many yd³ of a material; null where the material doesn't say. */
export function worth(yd3, m) {
  const tons = m?.density ? yd3 * m.density : null, units = byYard(m) ? yd3 : tons;
  return { tons, value: units !== null && m?.value ? Math.round(units * m.value * 100) / 100 : null };
}

/** "$1,234" or "1,234 USD". */
export const money = (currency, v, digits = 0) => (/^[a-z]/i.test(currency) ? `${fmt(v, digits)} ${currency}` : `${currency}${fmt(v, digits)}`);

/** What the details panel says under a labeled stockpile; '' when there are no tons or worth to tell. */
export function stockText(list, { material, label }) {
  const m = materialOf(list, material), yd3 = labelYd3(label);
  if (!m || !Number.isFinite(yd3)) return '';
  const { tons, value } = worth(yd3, m);
  return [
    tons !== null && `${m.name}: ${fmt(tons, 0)} tons at ${fmt(m.density)} tons/yd³`,
    value !== null && `Worth ${money(list.currency, value, byYard(m) ? 2 : 0)} at ${money(list.currency, m.value, 2)} per ${byYard(m) ? 'yd³' : 'ton'}`,
  ].filter(Boolean).join('\n');
}

/**
 * The report's sums, by material and over all. `piles`: [{ yd3, material (or null) }]. A sum of tons or
 * value covers the piles that have one; `noTons` and `noValue` count those that don't.
 */
export function totals(piles) {
  const groups = new Map();
  for (const p of piles) {
    const key = p.material?.id ?? '';
    const g = groups.get(key) ?? { material: p.material ?? null, count: 0, yd3: 0, tons: null, value: null };
    const w = worth(p.yd3, p.material);
    g.count++; g.yd3 += p.yd3;
    if (w.tons !== null) g.tons = (g.tons ?? 0) + w.tons;
    if (w.value !== null) g.value = (g.value ?? 0) + w.value;
    groups.set(key, g);
  }
  // By name, undefined last.
  const rows = [...groups.values()].sort((a, b) => !a.material - !b.material || (a.material?.name ?? '').localeCompare(b.material?.name ?? ''));
  const sum = (k) => rows.reduce((s, g) => (g[k] === null ? s : (s ?? 0) + g[k]), null);
  return { rows, count: piles.length, yd3: sum('yd3') ?? 0, tons: sum('tons'), value: sum('value'), noTons: piles.filter((p) => !p.material?.density).length, noValue: piles.filter((p) => worth(p.yd3, p.material).value === null).length };
}

/**
 * Pairs of volumes with the same outline, so the same pile counted twice: [[a, b], …].
 * Outlines are [lon, lat] corners; the same box to about 3 ft, and the same area to 2%.
 */
export function sameOutline(volumes) {
  const shape = (v) => {
    const c = v.geometry.coordinates[0], xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
    const area = c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]; return s + (p[0] - xs[0]) * (q[1] - ys[0]) - (q[0] - xs[0]) * (p[1] - ys[0]); }, 0);
    return { v, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], area: Math.abs(area) };
  };
  const all = volumes.map(shape), pairs = [];
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
    if (a.box.every((x, k) => Math.abs(x - b.box[k]) < 1e-5) && Math.abs(a.area - b.area) <= 0.02 * a.area) pairs.push([a.v, b.v]);
  }));
  return pairs;
}

// ---------- the same in 2D and 3D

/**
 * The "Material" picker in the details panel. `onPick(id)` when one is chosen, `onManage()` for the
 * list itself (null when this viewer may not change it). Returns show(markup, list, editable).
 */
export function setupMaterialPicker($, { onPick, onManage }) {
  const pick = $('d-material');
  pick.onchange = () => onPick(pick.value);
  $('d-materials').hidden = !onManage;
  $('d-materials').onclick = onManage;
  return (m, list, editable) => {
    const isVol = m.kind === 'Volume', mat = isVol ? materialOf(list, m.material) : null;
    $('d-material-wrap').hidden = !isVol || !editable || (!list.items.length && !onManage);
    pick.replaceChildren(new Option('Undefined', ''), ...[...list.items].sort((a, b) => a.name.localeCompare(b.name)).map((i) => new Option(i.name, i.id)));
    pick.value = mat?.id ?? '';
    pick.disabled = !list.items.length;
    $('d-colors').hidden = !!mat;
    $('d-colors-label').textContent = mat ? `Color: set by ${mat.name}` : 'Color';
    const text = isVol ? stockText(list, m) : '';
    $('d-stock').textContent = text;
    $('d-stock').hidden = !text;
  };
}

/**
 * The floor under a pile, from its corners' heights: the average of those within a foot of the lowest.
 * Corners up on a bin's walls don't count, and no single rough corner decides it.
 */
export function floorOf(heights) {
  const z = heights.filter(Number.isFinite), low = Math.min(...z), on = z.filter((h) => h <= low + 1);
  return on.reduce((s, h) => s + h, 0) / on.length;
}

/**
 * "Compare to" in the details panel: what a Volume is measured from. The surface between its corners
 * suits a pile on open ground; a flat elevation suits one in a bin, whose corners are up on the walls.
 * `heights()` resolves to the corners' heights (ft), for a floor to start from; `onPick(ft or null)` saves it.
 * Returns show(baseFt, editable, isVolume); it also puts the page's own "Base surface" choice on a pile's flat
 * elevation, and back again for the next one, so the result shown is the one saved.
 */
export function setupBasePicker($, { heights, onPick }) {
  const pick = $('d-base'), at = $('d-base-ft');
  let saved = null, matched = false;
  const draw = (flat) => { pick.value = flat ? 'flat' : ''; at.hidden = !flat; };
  pick.onchange = async () => {
    if (!pick.value) { draw(false); if (saved !== null) onPick(null); return; }
    draw(true);
    at.value = '';
    const ft = await heights().then(floorOf, () => NaN);
    if (pick.value && !at.value && Number.isFinite(ft)) { at.value = ft.toFixed(2); onPick(Number(at.value)); } else at.focus();
  };
  at.onchange = () => { if (at.value && Number.isFinite(Number(at.value))) onPick(Number(at.value)); };
  return (baseFt, editable, isVolume = true) => {
    saved = Number.isFinite(baseFt) ? baseFt : null;
    $('d-base-wrap').hidden = !isVolume || !editable;
    draw(saved !== null);
    at.value = saved ?? '';
    if (!isVolume) return;
    if (saved !== null) { $('vol-base').value = 'custom'; $('vol-custom').value = saved; matched = true; } else if (matched) { $('vol-base').value = 'triangulated'; matched = false; }
    $('vol-custom-wrap').hidden = $('vol-base').value !== 'custom';
  };
}

/** The Stockpiles buttons under the list of measurements. Returns update({ volumes, dir }). */
export function setupStockButtons($, { onManage }) {
  $('stock-materials').hidden = !onManage;
  $('stock-materials').onclick = onManage;
  return ({ volumes, dir }) => {
    $('stock').hidden = !volumes && !onManage;
    $('stock-report').hidden = !volumes;
    $('stock-report').href = `./stockpiles.html${location.search}#${dir}`;
  };
}

/** Opens the materials panel (materialspanel.js, loaded when first used). */
export async function openMaterials(args) {
  const { showMaterials } = await import('./materialspanel.js');
  showMaterials(args);
}
