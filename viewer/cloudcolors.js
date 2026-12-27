// What the 3D page's points can be colored by, and which of them show (no DOM, tested in
// cloudcolors.test.js). The converter writes what a cloud holds into flight.json's `cloud`
// ({ lidar, color, intensity: [low, high] | null, classes: [...] }); clouds converted before that
// have none, and are taken to be points made from photos, in color.

export const CLASS_NAMES = {
  0: 'Never classified', 1: 'Unclassified', 2: 'Ground', 3: 'Low vegetation', 4: 'Medium vegetation',
  5: 'High vegetation', 6: 'Building', 9: 'Water', 10: 'Rail', 11: 'Road surface', 13: 'Guard wire',
  14: 'Power line', 15: 'Transmission tower', 16: 'Wire connector', 17: 'Bridge deck',
};
const GROUND = 2;
// Low and high noise: birds, dust, stray returns. Never shown.
const NOISE = [7, 18];

/** Every cloud's classes together, noise left out, lowest first. */
export function classesOf(flights) {
  const all = new Set(flights.flatMap((f) => f.cloud?.classes ?? []));
  return [...all].filter((c) => !NOISE.includes(c)).sort((a, b) => a - b);
}

/**
 * The choices for these flights' clouds: [{ id, name }], best first (the first is the one to
 * start with). One is offered when every cloud can show it.
 */
export function colorChoices(flights) {
  const every = (test) => flights.length > 0 && flights.every((f) => test(f.cloud));
  const sorted = every((c) => c?.classes?.some((k) => k > 1 && !NOISE.includes(k)));
  return [
    every((c) => c?.color !== false) && { id: 'photo', name: 'Photo color' },
    { id: 'height', name: 'Elevation' },
    every((c) => c?.intensity) && { id: 'intensity', name: 'Intensity (laser brightness)' },
    sorted && { id: 'class', name: 'Type (ground, trees, buildings)' },
  ].filter(Boolean);
}

/** Whether "Ground only" would hide something and leave something, on every cloud. */
export const canShowGround = (flights) => flights.length > 0 && flights.every((f) => {
  const classes = classesOf([f]);
  return classes.includes(GROUND) && classes.length > 1;
});

/** Giro3D's point filters: noise is always out; `ground`: only points on the ground. */
export function cloudFilters(ground) {
  return ground
    ? [{ dimension: 'Classification', operator: 'equal', value: GROUND }]
    : [{ dimension: 'Classification', operator: 'not_in', values: new Set(NOISE) }];
}

export const isLidar = (f) => f?.cloud?.lidar === true;

/**
 * Heights to spread the colors over, in the site's own units: the elevation model's where there is
 * one (a stray point would leave everything else one color), or else the cloud's own. One range for
 * all clouds shown, so a color is the same height on both dates.
 */
export function heightRange(flights, boxes, vToFt) {
  const ranges = flights.map((f, i) => (f.dsmRangeFt?.every(Number.isFinite) ? f.dsmRangeFt.map((v) => v / vToFt) : boxes[i])).filter(Boolean);
  if (!ranges.length) return [0, 1];
  const low = Math.min(...ranges.map((r) => r[0])), high = Math.max(...ranges.map((r) => r[1]));
  return [low, high > low ? high : low + 1];
}

/** `n` colors evenly along `stops` ([r, g, b] of 0-255), as [r, g, b] of 0-1. */
export function rampColors(stops, n = 256) {
  return Array.from({ length: n }, (_, i) => {
    const at = (i / (n - 1)) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(at)), t = at - k;
    return stops[k].map((v, c) => (v + (stops[k + 1][c] - v) * t) / 255);
  });
}

// The 2D map's elevation colors (main.js), low to high.
export const HEIGHT_STOPS = [[43, 131, 186], [171, 221, 164], [255, 255, 191], [253, 174, 97], [215, 25, 28]];
export const GRAY_STOPS = [[30, 32, 36], [250, 250, 250]];
