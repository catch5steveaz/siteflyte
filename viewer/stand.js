// "Stand at a pile": where to put the camera so it is a person on the ground at the foot of a pile,
// looking up at its peak. Plain functions, no DOM.

const EYE_FT = 6; // a person's eye height
const RINGS_FT = [3, 8, 16, 28]; // how far around to look for higher ground
const around = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8);

/** Walks uphill from (x, y) to the top: [x, y, z]. */
export function peakFrom(x, y, height, h) {
  let best = [x, y, height(x, y)];
  if (best[2] === null) return null;
  for (let step = 0; step < 80; step++) {
    let next = best;
    for (const ft of RINGS_FT) for (const a of around) {
      const px = best[0] + Math.cos(a) * ft * h, py = best[1] + Math.sin(a) * ft * h, z = height(px, py);
      if (z !== null && z > next[2] + 1e-6) next = [px, py, z];
    }
    if (next === best) break;
    best = next;
  }
  return best;
}

/** Going out from the peak at angle `a`: how many feet to where the slope ends, or null (off the site). */
function footOf(peak, a, height, h, v) {
  const at = (ft) => height(peak[0] + Math.cos(a) * ft * h, peak[1] + Math.sin(a) * ft * h);
  for (let ft = 4; ft <= 800; ft += 4) {
    const here = at(ft), on = at(ft + 16);
    if (here === null || on === null) return null;
    if (peak[2] - here > 3 * v && here - on < 2 * v) return ft;
  }
  return null;
}

/**
 * The camera for standing at the foot of the pile at `p` ([x, y, z], the spot clicked), on the side
 * `from` ([x, y]) is on if there is room: { eye, target, peak: feet above the ground stood on }.
 * On flat ground it is simply standing there, looking the way `from` was. `height(x, y)` is the
 * ground or null off the site; `h` and `v` are the site's units per foot, across and up.
 */
export function standAt(p, from, height, h, v) {
  const facing = Math.atan2(from[1] - p[1], from[0] - p[0]); // from the pile toward the camera
  const peak = peakFrom(p[0], p[1], height, h);
  if (peak) {
    // The camera's own side first, then further and further round.
    const sides = [...around].map((a) => (a <= Math.PI ? a : a - 2 * Math.PI)).sort((a, b) => Math.abs(a) - Math.abs(b));
    const spots = sides.map((turn) => {
      const a = facing + turn;
      const at = (ft) => [peak[0] + Math.cos(a) * ft * h, peak[1] + Math.sin(a) * ft * h];
      const foot = footOf(peak, a, height, h, v);
      return foot === null ? null : { at, foot, tall: (peak[2] - height(...at(foot))) / v };
    }).filter((s) => s?.tall >= 4);
    const tallest = Math.max(...spots.map((s) => s.tall));
    for (const { at, foot, tall } of spots) {
      if (tall < tallest * 0.7) continue; // a dip between two piles is not the bottom
      const far = foot + Math.max(12, tall * 0.8); // back far enough to take in the peak
      const spot = at(far), ground = height(...spot);
      if (ground === null || (peak[2] - ground) / v < tall * 0.9) continue; // up on something else
      const eye = [...spot, ground + EYE_FT * v];
      // Nothing between the eyes and the peak.
      const clear = Array.from({ length: 24 }, (_, i) => (i + 1) / 26).every((t) => {
        const z = height(eye[0] + (peak[0] - eye[0]) * t, eye[1] + (peak[1] - eye[1]) * t);
        return z === null || z <= eye[2] + (peak[2] - eye[2]) * t + 1.5 * v;
      });
      // Looking at the upper part, so the ground at your feet is in view as well.
      if (clear) return { eye, target: [peak[0], peak[1], eye[2] + (peak[2] - eye[2]) * 0.6], peak: tall };
    }
  }
  const ground = height(p[0], p[1]) ?? p[2];
  const eye = [p[0], p[1], ground + EYE_FT * v];
  return { eye, target: [p[0] - Math.cos(facing) * 60 * h, p[1] - Math.sin(facing) * 60 * h, eye[2]], peak: 0 };
}
