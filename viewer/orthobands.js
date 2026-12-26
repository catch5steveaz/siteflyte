// How an orthomosaic marks its empty parts (no DOM or Giro3D, tested in orthobands.test.js).

/**
 * Which bands to read of a photo with `count` of them, and the value that, in all of red, green and
 * blue, means empty (null when a see-through band says it, or nothing does).
 */
export function orthoBands(count, nodata) {
  if (count >= 4) return { channels: [0, 1, 2, 3], empty: null };
  const empty = Number.isFinite(nodata) ? nodata : null;
  return { channels: count === 3 ? [0, 1, 2] : [0], empty: count === 3 ? empty : null };
}

/** Makes the pixels of `data` (RGBA) see-through whose three colors are all `empty`. True if any was. */
export function clearEmpty(data, empty) {
  let any = false;
  for (let i = 0; i < data.length; i += 4)
    if (data[i] === empty && data[i + 1] === empty && data[i + 2] === empty) { data[i + 3] = 0; any = true; }
  return any;
}
