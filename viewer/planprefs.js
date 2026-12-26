// What this browser remembers about each plan, KML or KMZ: shown or not, how see-through, and which
// of its layers or folders are off. The same in 2D and 3D; nobody else's view changes.
import { layerVisibilityKey } from './drawings.js';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* private mode */ } };

export const planShown = (id) => ({ get: () => read(`wdd-plan-shown-${id}`) !== '0', set: (on) => write(`wdd-plan-shown-${id}`, on ? '1' : '0') });
export const planOpacity = (id, start) => ({ get: () => Number(read(`wdd-plan-opacity-${id}`)) || start, set: (v) => write(`wdd-plan-opacity-${id}`, v) });

/** The names of its layers that are off: as the file came, or as this browser last left them. */
export function hiddenFolders(o) {
  const off = new Set();
  for (const l of o.drawing?.layers ?? []) if ((read(layerVisibilityKey(o.id, l.name)) ?? (l.on === false ? '0' : '1')) === '0') off.add(l.name);
  return off;
}
