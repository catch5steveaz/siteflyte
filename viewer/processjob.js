// topflight-job.json: what the "Process photos" page (process.js) hands to processing/process.py.
// Plain functions, no DOM, so `node --test` can load it.

export const JOB_FILE = 'topflight-job.json';
/** Folders process.py makes beside the photos. */
export const SKIP_DIRS = ['_processing', 'Results'];

/**
 * Points are written in the site's own system and height unit; pixels count from the middle of the
 * photo's first pixel, as ODX does. `lon`, `lat`, `zRaw`, `unit` and `skips` let the page open it again.
 */
export function makeJob({ code, siteName, date, crs, photos, points, quality, ftToM, forward }) {
  const vUnit = crs.vToFt === 1 ? (crs.unit === 'ft' ? 'ft' : 'ftUS') : 'm';
  const mid = (k) => photos.reduce((s, p) => s + p.pose[k], 0) / photos.length;
  const toSite = (p) => (p.zRaw * (p.unit === 'm' ? 1 : ftToM)) / (vUnit === 'm' ? 1 : ftToM);
  return {
    version: 1, site: { code, name: siteName }, date,
    crs: { code: crs.code ?? null, name: crs.name, proj4: crs.proj4, unit: crs.unit, vUnit, vDatum: crs.vDatum ?? 'none', vName: crs.vName ?? '' },
    center: [mid('lon'), mid('lat')], quality,
    megapixels: Math.max(...photos.map((p) => (p.pose.width * p.pose.height) / 1e6)) || 20, overlapM: partOverlap(photos),
    gcps: points.map((p) => {
      const [x, y] = forward([p.lon, p.lat]);
      return { name: p.name, role: p.role, x, y, z: toSite(p), lon: p.lon, lat: p.lat, zRaw: p.zRaw, unit: p.unit, skips: [...p.skips],
        marks: [...p.marks].map(([photo, m]) => ({ photo, px: m.x - 0.5, py: m.y - 0.5 })) };
    }),
  };
}

/**
 * How far parts of a big job should reach into each other, in meters: about three photo spacings.
 * From how far each of a sample of photos is from its eighth nearest.
 */
export function partOverlap(photos) {
  if (photos.length < 20) return 100;
  const k = Math.cos((photos[0].pose.lat * Math.PI) / 180) * 111320;
  const at = photos.map(({ pose }) => [pose.lon * k, pose.lat * 110950]);
  const step = Math.ceil(at.length / 200), far = [];
  for (let i = 0; i < at.length; i += step) far.push(at.map((q) => Math.hypot(q[0] - at[i][0], q[1] - at[i][1])).sort((a, b) => a - b)[8]);
  const reach = far.sort((a, b) => a - b)[far.length >> 1];
  return Math.round(Math.min(150, Math.max(30, 3 * reach * Math.sqrt(Math.PI / 8))));
}

/** The page's points from a saved job, without marks in photos that are gone. Null when there are none. */
export function restore(job, paths) {
  if (job?.version !== 1 || !Array.isArray(job.gcps) || !job.gcps.length) return null;
  return job.gcps.filter((g) => Number.isFinite(g.lon) && Number.isFinite(g.lat) && Number.isFinite(g.zRaw)).map((g) => ({
    name: g.name, role: g.role === 'check' ? 'check' : 'gcp', lon: g.lon, lat: g.lat, zRaw: g.zRaw, unit: g.unit, skips: new Set(g.skips ?? []),
    marks: new Map((g.marks ?? []).filter((m) => paths.has(m.photo)).map((m) => [m.photo, { x: m.px + 0.5, y: m.py + 0.5 }])),
  }));
}

/** Whether it can be processed, and what to say about it: { ok, say, kind }. */
export function ready(count, crs, points) {
  if (count < 5 || !crs) return { ok: false, say: '' };
  const marked = points.filter((p) => p.marks.size);
  const thin = marked.filter((p) => p.marks.size < 3);
  const gcps = marked.filter((p) => p.role === 'gcp' && p.marks.size >= 3).length, checks = marked.filter((p) => p.role === 'check').length;
  if (!marked.length) return { ok: true, kind: '', say: 'Nothing is marked, so heights will come from the drone’s GPS. They won’t match a surveyed flight.' };
  if (thin.length) return { ok: false, kind: 'bad', say: `${thin.map((p) => p.name).join(', ')}: mark in at least 3 photos (5 is better), or remove the marks.` };
  if (gcps < 3) return { ok: false, kind: 'bad', say: `${gcps} GCP${gcps === 1 ? ' is' : 's are'} marked. At least 3 are needed, and 5 or more spread over the site is better.` };
  if (!checks) return { ok: true, kind: '', say: 'Ready, but no checkpoint is marked. Without one, the report can’t prove the accuracy.' };
  if (gcps < 5) return { ok: true, kind: '', say: `Ready with ${gcps} GCPs. Five or more spread over the site is safer.` };
  return { ok: true, kind: 'good', say: `Ready: ${gcps} GCPs and ${checks} checkpoint${checks === 1 ? '' : 's'}.` };
}
