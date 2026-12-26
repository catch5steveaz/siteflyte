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

// Where photos and panoramas were taken: a blue disc with a white ring, a camera for a photo and a
// globe for a 360° panorama. The same drawing is in the list of layers.
const SPOT = '#2456d6';
const GLYPH = {
  photo: '<path d="M16.2 13.2 L17.5 11 H22.5 L23.8 13.2 H27 A2 2 0 0 1 29 15.2 V25 A2 2 0 0 1 27 27 H13 A2 2 0 0 1 11 25 V15.2 A2 2 0 0 1 13 13.2 Z" fill="#fff"/>'
    + `<circle cx="20" cy="19.9" r="4.3" fill="${SPOT}"/><circle cx="20" cy="19.9" r="2.5" fill="#fff"/>`,
  pano: '<g fill="none" stroke="#fff" stroke-width="1.8"><circle cx="20" cy="20" r="8.6"/><ellipse cx="20" cy="20" rx="3.9" ry="8.6"/><path d="M12.3 16.6 H27.7 M12.3 23.4 H27.7"/></g>',
};
/** The disc for a 'photo' or a 'pano', 40 x 40 with its center in the middle, as an image address. */
export const spotSvg = (kind) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">'
  + '<circle cx="20" cy="21" r="18" fill="#000" fill-opacity=".28"/>'
  + `<circle cx="20" cy="20" r="16.5" fill="${SPOT}" stroke="#fff" stroke-width="2.4"/>${GLYPH[kind]}</svg>`);
/** The way a photo's camera faced: a point on the disc's rim, up, in a 56 x 56 image to turn round its middle. */
export const facingSvg = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><path d="M28 1.5 L36 13 H20 Z" fill="#fff" stroke="#14171c" stroke-width="1.2" stroke-linejoin="round"/></svg>');
/** How big the discs are: smaller from far off, where many sit close together. `res` is meters a pixel. */
export const spotScale = (res, hover) => (res > 1.2 ? 0.7 : res > 0.4 ? 0.85 : 1) * (hover ? 1.18 : 1);
