// Heights carried on past the edge of a survey and into its gaps. The 3D surface is not drawn where
// there are no heights, but its corners still need one there: at zero, the ground would drop off the
// edge of the site in tall walls. One quick pass each way, so a phone can do it for every piece.

/**
 * `data` holds `channels` numbers a pixel, height first and "has a height" (over 0) last. Gives each
 * pixel without one the height of a near pixel that has one; the last channel is left alone, so
 * they stay undrawn. Returns false if there was nothing to fill from, or nothing to fill.
 */
export function fillHeights(data, width, height, channels) {
  const n = width * height;
  const far = new Float32Array(n);
  let gaps = 0;
  for (let i = 0; i < n; i++) if (!(data[i * channels + channels - 1] > 0)) { far[i] = Infinity; gaps++; }
  if (!gaps || gaps === n) return false;
  const near = (i, j, d) => { if (far[j] + d < far[i]) { far[i] = far[j] + d; data[i * channels] = data[j * channels]; } };
  for (const step of [1, -1]) {
    const first = step > 0 ? 0 : n - 1;
    for (let k = 0, i = first; k < n; k++, i += step) {
      if (!far[i]) continue;
      const x = i % width, back = step > 0 ? x > 0 : x < width - 1, ahead = step > 0 ? x < width - 1 : x > 0;
      const up = i - step * width;
      if (back) near(i, i - step, 1);
      if (up < 0 || up >= n) continue;
      near(i, up, 1);
      if (back) near(i, up - step, Math.SQRT2);
      if (ahead) near(i, up + step, Math.SQRT2);
    }
  }
  return true;
}

/**
 * Whether a piece of ground `across` wide and `away` from the camera (same units) covers more of a
 * screen `pixels` high than its picture, `texture` pixels wide, can fill. `fov` is in degrees.
 */
export function wantsFiner({ across, away, fov, pixels, texture, threshold }) {
  const perUnit = pixels / (2 * Math.tan((fov * Math.PI) / 360)); // pixels of a unit, one unit away
  return across * perUnit >= texture * threshold * Math.max(away, 1e-6);
}
