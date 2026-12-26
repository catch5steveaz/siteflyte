// The "Markups and measurements" switch under Layers, the same one in 2D and 3D. Off takes them off
// the map in this browser only: nothing is deleted, and nobody else's view changes. The list in the
// sidebar stays, and the one open in the details panel still shows, so a hidden one can be looked up.
const KEY = (dataBase) => `siteflyte-markups-hidden:${dataBase}`;

/** Whether a finished markup is drawn: all of them when on, only the open one when off. */
export const markupShown = (on, isOpen) => on || isOpen;

/** The choice, remembered per site so it carries over between 2D, 3D and the dates. */
export function readMarkupsOn(dataBase, storage) {
  try { return storage().getItem(KEY(dataBase)) !== '1'; } catch { return true; }
}
export function writeMarkupsOn(dataBase, on, storage) {
  try { if (on) storage().removeItem(KEY(dataBase)); else storage().setItem(KEY(dataBase), '1'); } catch { /* private mode */ }
}

/** Wires the checkbox. `changed()` runs after each switch; `setCount(n)` writes "(n)" after the label. */
export function setupMarkupLayer({ dataBase, toggle, count, changed, storage = () => localStorage }) {
  let on = readMarkupsOn(dataBase, storage);
  toggle.checked = on;
  toggle.onchange = () => {
    on = toggle.checked;
    writeMarkupsOn(dataBase, on, storage);
    changed();
  };
  return {
    shows: (isOpen) => markupShown(on, isOpen),
    get on() { return on; },
    setCount: (n) => { count.textContent = n ? ` (${n})` : ''; },
  };
}

/** The list's note while they are off, so a new or saved one never looks lost. */
export const HIDDEN_NOTE = 'Hidden on the map. Click one to see it, or turn them on under Layers.';

// ---------- how see-through: one slider each for markers, lines and measurements, on top of each
// markup's own opacity. Remembered per site in this browser, the same in 2D and 3D.
export const FADES = [['markers', 'Markers'], ['lines', 'Lines'], ['measurements', 'Measurements']];
export const fadeGroup = (kind) => (kind === 'Marker' ? 'markers' : kind === 'Line' ? 'lines' : 'measurements');
const FADE_KEY = (dataBase, group) => `siteflyte-fade-${group}:${dataBase}`;
export function readFade(dataBase, group, storage = () => localStorage) {
  let v = NaN;
  try { v = Number(storage().getItem(FADE_KEY(dataBase, group)) ?? NaN); } catch { /* private mode */ }
  return v >= 10 && v <= 100 ? v : 100;
}

/** Builds the sliders in `host`. Returns `(kind) => 0.1 to 1`; `changed()` runs as one moves. */
export function setupFades({ dataBase, host, changed, storage = () => localStorage }) {
  const now = {};
  for (const [group, label] of FADES) {
    now[group] = readFade(dataBase, group, storage);
    const row = document.createElement('label');
    row.className = 'fade-row';
    const name = document.createElement('span');
    name.textContent = label;
    const slider = Object.assign(document.createElement('input'), { type: 'range', min: '10', max: '100', step: '5' });
    slider.value = String(now[group]);
    slider.setAttribute('aria-label', `Opacity of ${label.toLowerCase()}`);
    const pct = document.createElement('span');
    pct.className = 'plan-pct';
    pct.textContent = `${now[group]}%`;
    slider.oninput = () => {
      now[group] = Number(slider.value);
      pct.textContent = `${slider.value}%`;
      try { storage().setItem(FADE_KEY(dataBase, group), slider.value); } catch { /* private mode */ }
      changed();
    };
    row.append(name, slider, pct);
    host.append(row);
  }
  return (kind) => now[fadeGroup(kind)] / 100;
}
