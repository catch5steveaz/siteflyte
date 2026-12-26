// Issues on photos: the severity scale and the sums and wording shared by the photo page and the
// report. Plain functions, no DOM, so `node --test` can load them.

// 1 (minor) to 5 (critical). `ink` is the text color that reads on `color`.
export const SEVERITY = {
  1: { word: 'Minor', color: '#3fa34d', ink: '#0b0d10' },
  2: { word: 'Low', color: '#a6c93a', ink: '#0b0d10' },
  3: { word: 'Moderate', color: '#f7c52b', ink: '#0b0d10' },
  4: { word: 'Serious', color: '#f5822a', ink: '#0b0d10' },
  5: { word: 'Critical', color: '#c4120e', ink: '#ffffff' },
};

/** photo id → its worst severity. */
export function worstByPhoto(issues) {
  const out = new Map();
  for (const i of issues) out.set(i.photoId, Math.max(out.get(i.photoId) ?? 0, i.severity));
  return out;
}

/** { 1: n, ..., 5: n } */
export function countBySeverity(issues) {
  const out = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const i of issues) out[i.severity]++;
  return out;
}

/** Worst first, then in the order they were marked. */
export const worstFirst = (issues) => [...issues].sort((a, b) => b.severity - a.severity || a.n - b.n);

/** The photos a filter leaves: "all", "issues" (any), or "3" (severity 3 and up); and one day or "all". */
export function filterPhotos(photos, issues, filter, day = 'all') {
  const worst = worstByPhoto(issues);
  const least = filter === 'issues' ? 1 : filter === 'all' ? 0 : Number(filter);
  return photos.filter((p) => (day === 'all' || p.flightDir === day) && (worst.get(p.id) ?? 0) >= least);
}

/** Box fractions (from the top left) ↔ an extent in the photo's pixels with y up, as OpenLayers draws it. */
export const boxToExtent = (b, W, H) => [b.x * W, H - (b.y + b.h) * H, (b.x + b.w) * W, H - b.y * H];
export function extentToBox([x0, y0, x1, y1], W, H) {
  const c = (v, max) => Math.min(max, Math.max(0, v));
  const [l, r] = [c(Math.min(x0, x1), W), c(Math.max(x0, x1), W)];
  const [b, t] = [c(Math.min(y0, y1), H), c(Math.max(y0, y1), H)];
  return { x: l / W, y: (H - t) / H, w: (r - l) / W, h: (t - b) / H };
}

/** The part of the photo a report's close-up shows: the box with room around it, inside the photo. */
export function closeUp(b, W, H, margin = 0.35) {
  const m = Math.max(b.w * W, b.h * H) * margin;
  const x = Math.max(0, b.x * W - m), y = Math.max(0, b.y * H - m);
  return { x, y, w: Math.min(W, (b.x + b.w) * W + m) - x, h: Math.min(H, (b.y + b.h) * H + m) - y };
}

const when = (takenAt) => {
  const [d, t] = takenAt.split('T');
  const [h, m] = (t ?? '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? `${d} ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : d;
};
/** A photo's name, and when it was taken, in words. */
export const nameWhen = (p) => {
  const time = p.takenAt ? when(p.takenAt) : '';
  return { name: p.name || (time ? `Photo ${time}` : 'Photo'), time };
};
