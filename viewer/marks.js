// Markers and lines: markups that point something out (a corner, a boundary) rather than measure.
// What 2D and 3D share about them. Plain functions, no DOM, so `node --test` can load them.

/** The kinds drawn along a line. */
export const isLineKind = (kind) => kind === 'Distance' || kind === 'Line';
/** The kinds that show their name on the map, not a measurement. */
export const isMark = (kind) => kind === 'Marker' || kind === 'Line';

const MARK_COLOR = { Marker: '#2f8fff', Line: '#ff3b30' };
/** A markup's color until someone picks one: its kind's own, or `other` (measurements). */
export const kindColor = (kind, other) => MARK_COLOR[kind] ?? other;

/** The text on the map for a finished markup; '' for none. */
export function mapLabel({ n, kind, name, label }) {
  if (kind === 'Line') return name || '';
  if (kind === 'Marker') return name || `Marker ${n}`;
  return `${n}  ${name ? `${name} · ` : ''}${label}`;
}

/** Its line in the list. */
export function listLabel({ n, kind, name, label }) {
  if (kind === 'Marker') return `${n}  ${name || 'Marker'}`;
  return `${n}  ${name || kind}: ${String(label).replace('Volume · ', '')}`;
}

/** What the details panel says about a marker: where it is, in the site's system and as GPS. */
export const markerText = ([x, y], [lon, lat], unit) =>
  `X (easting): ${x.toFixed(2)} ${unit}\nY (northing): ${y.toFixed(2)} ${unit}\nLatitude: ${lat.toFixed(6)}\nLongitude: ${lon.toFixed(6)}`;

/** A map pin in this color, its tip at the bottom middle, as an image address. */
export const PIN_SIZE = [30, 40];
export const pinSvg = (color, on = false) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40" viewBox="0 0 30 40"><path d="M15 39 C13 32 2 25 2 14.5 A13 13 0 0 1 28 14.5 C28 25 17 32 15 39 Z" fill="${color}" stroke="${on ? '#ffffff' : '#14171c'}" stroke-width="${on ? 3 : 1.5}" stroke-linejoin="round"/><circle cx="15" cy="14.5" r="5" fill="#ffffff"/></svg>`);
