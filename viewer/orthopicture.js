// A piece of a flight's orthomosaic as a canvas, with shapes drawn on it: the pictures in the
// stockpile report. Everything is in web mercator (EPSG:3857), the orthomosaic's own system.
import { fromUrl } from 'geotiff';
import { orthoBands, clearEmpty } from './orthobands.js';

const R = 6378137;
export const toMercator = ([lon, lat]) => [(lon * Math.PI * R) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];

/** The box round these points with room to spare, widened to `aspect` (width / height). */
export function frameOf(pts, aspect, { margin = 0.18, least = 20 } = {}) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let w = Math.max(x1 - x0, least) * (1 + 2 * margin), h = Math.max(y1 - y0, least) * (1 + 2 * margin);
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
}

/** Opens the orthomosaic. draw(canvas, box, width) paints the part in `box` and returns point → pixel. */
export async function openOrtho(url) {
  const tiff = await fromUrl(url, { blockSize: 256 * 1024, cacheSize: 256 });
  const full = await tiff.getImage(0), levels = [];
  const [ox, oy] = full.getOrigin();
  for (let i = 0; i < (await tiff.getImageCount()); i++) {
    const img = i ? await tiff.getImage(i) : full;
    const [rx, ry] = img.getResolution(full);
    levels.push({ img, rx: Math.abs(rx), ry: Math.abs(ry) });
  }
  const { channels, empty } = orthoBands(full.getSamplesPerPixel(), full.getGDALNoData());
  return async (canvas, box, width) => {
    const k = width / (box[2] - box[0]); // pixels per meter
    canvas.width = width;
    canvas.height = Math.round((box[3] - box[1]) * k);
    const at = ([x, y]) => [(x - box[0]) * k, (box[3] - y) * k];
    // The coarsest level still as sharp as the picture.
    const L = levels.filter((l) => l.rx <= 1 / k).at(-1) ?? levels[0];
    const c0 = Math.max(0, Math.floor((box[0] - ox) / L.rx)), c1 = Math.min(L.img.getWidth(), Math.ceil((box[2] - ox) / L.rx));
    const r0 = Math.max(0, Math.floor((oy - box[3]) / L.ry)), r1 = Math.min(L.img.getHeight(), Math.ceil((oy - box[1]) / L.ry));
    if (c1 <= c0 || r1 <= r0) return at;
    const w = c1 - c0, h = r1 - r0;
    const raw = await L.img.readRasters({ window: [c0, r0, c1, r1], samples: channels, interleave: true });
    const n = channels.length, px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      for (let b = 0; b < 3; b++) px[4 * i + b] = raw[n * i + (n >= 3 ? b : 0)];
      px[4 * i + 3] = n === 4 ? raw[n * i + 3] : 255;
    }
    if (empty !== null) clearEmpty(px, empty);
    const part = document.createElement('canvas');
    part.width = w; part.height = h;
    part.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const [x, y] = at([ox + c0 * L.rx, oy - r0 * L.ry]);
    g.drawImage(part, x, y, w * L.rx * k, h * L.ry * k);
    return at;
  };
}

/** A pile's outline (pixels) in its color, over a dark edge so it reads on any ground. */
export function drawOutline(g, pts, color, line, fill = 0.28) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.lineJoin = 'round';
  g.globalAlpha = fill; g.fillStyle = color; g.fill(); g.globalAlpha = 1;
  g.lineWidth = line * 2; g.strokeStyle = 'rgba(0,0,0,.65)'; g.stroke();
  g.lineWidth = line; g.strokeStyle = color; g.stroke();
}

/** Its number on a dark disc in the middle. */
export function drawNumber(g, pts, text, size) {
  const x = pts.reduce((s, p) => s + p[0], 0) / pts.length, y = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  g.font = `700 ${size}px "Segoe UI", system-ui, Arial, sans-serif`;
  const w = Math.max(size * 1.5, g.measureText(text).width + size * 0.8), h = size * 1.5;
  g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  g.fillStyle = '#14171c'; g.fill();
  g.lineWidth = size / 9; g.strokeStyle = '#ffffff'; g.stroke();
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + size * 0.05);
}

/** A round length in feet for a scale bar of at most `max` pixels: { ft, px }. */
export function scaleBar(pxPerFt, max) {
  let best = { ft: 1, px: pxPerFt };
  for (let p = 1; p <= 1e5; p *= 10) for (const m of [1, 2, 5]) if (m * p * pxPerFt <= max) best = { ft: m * p, px: m * p * pxPerFt };
  return best;
}
/** The scale bar, bottom left; `size` is how big it is drawn (2 for a picture shown at half width). */
export function drawScale(g, pxPerFt, size = 1) {
  const { width: W, height: H } = g.canvas, u = (size * W) / 100, { ft, px } = scaleBar(pxPerFt, W * 0.2 * size);
  g.font = `600 ${1.6 * u}px "Segoe UI", system-ui, Arial, sans-serif`;
  g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(u, H - 5 * u, px + 2 * u, 4 * u);
  g.fillStyle = '#14171c'; g.fillRect(2 * u, H - 2.3 * u, px, 0.5 * u);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText(`${ft.toLocaleString('en-US')} ft · north is up`, 2 * u, H - 2.9 * u, px);
}
