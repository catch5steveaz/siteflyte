// Whether a flight's 3D view exists yet (no DOM, tested in threed.test.js).
// The converter publishes a new flight's 2D first, marked "partial" while its 3D builds, and
// "failed3d" when the 3D then fails; both leave the 2D live. The 3D page and the 2D page's 3D
// link say so instead of looking like a load that failed.

export const THREE_D_CONVERTING = "This date's point cloud and mesh are still converting.";
export const THREE_D_FAILED = 'This date has no point cloud or mesh: their conversion failed.';

/** 'converting', 'failed', or null for a flight whose 3D is as its layers say. */
export function threeDState(f) {
  if (f?.failed3d === true) return 'failed';
  if (f?.partial === true) return 'converting';
  return null;
}

/** The sentence to show in place of the 3D view, or null. */
export function threeDNote(f) {
  const s = threeDState(f);
  return s === 'failed' ? THREE_D_FAILED : s === 'converting' ? THREE_D_CONVERTING : null;
}

/** The 2D page's link to 3D: its text and hover title for this flight. */
export function threeDLink(f) {
  const s = threeDState(f);
  // The surface is made of the 2D files, so it is there whatever became of the rest.
  if (s && f.layers?.includes('dsm')) return { text: '3D', title: threeDNote(f) };
  if (s === 'converting') return { text: '3D (converting)', title: THREE_D_CONVERTING };
  if (s === 'failed') return { text: '3D (none)', title: THREE_D_FAILED };
  return { text: '3D', title: '' };
}

/** The 2D page's big button: { text, ready }. Not ready means there is nothing to open in 3D, and why. */
export function threeDButton(f) {
  const has = (l) => f?.layers?.includes(l);
  if (has('dsm') && has('ortho')) return { text: 'Open in 3D', ready: true };
  const s = threeDState(f);
  if (s === 'converting') return { text: '3D is still converting', ready: false };
  if (has('pointcloud') || has('mesh')) return { text: 'Open in 3D', ready: true };
  return { text: 'No 3D: this date has no DSM', ready: false };
}

// Point cloud detail. Giro3D loads a finer part of the cloud once its screen error passes
// `subdivisionThreshold` (default 1); lower loads finer parts sooner: more points on screen,
// more downloading and more memory. Giro3D warns that below 1 can crash a weak device, so
// "normal" stays the default and "high" is the viewer's own choice, kept on that browser.
export const DETAIL_KEY = 'siteflyte.3d.detail';
export const DETAIL = { normal: 1, high: 0.5 };

/** The detail level a stored value names: 'high' or 'normal' (anything else). */
export function detailLevel(stored) {
  return stored === 'high' ? 'high' : 'normal';
}

/** Giro3D's subdivisionThreshold for a detail level. */
export const detailThreshold = (level) => DETAIL[detailLevel(level)];
