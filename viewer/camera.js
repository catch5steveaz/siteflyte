// The 3D camera's buttons: turn, lower, higher, back to the starting angle, back to the whole site,
// and a compass. Turning goes round whatever is in the middle of the screen, so a stockpile stays
// put while you walk round it.
import { lookAround, moveCamera } from './nav.js';
import { standAt } from './stand.js';

// The starting angle: facing north, looking down at 35 degrees.
export const START_TILT = (55 * Math.PI) / 180; // from straight down
const DIR = [0, -Math.sin(START_TILT), Math.cos(START_TILT)];

/** The camera for a whole box [w, s, e, n] at height z: { eye, target }. `aspect` is width / height. */
export function wholeView([w, s, e, n], z, fovDeg, aspect) {
  const target = [(w + e) / 2, (s + n) / 2, z];
  const half = Math.tan((fovDeg * Math.PI) / 360);
  // Far enough for the width across and the depth, which the tilt shortens.
  const far = Math.max((e - w) / 2 / (half * aspect), ((n - s) / 2) * (Math.cos(START_TILT) / half + Math.sin(START_TILT))) * 1.05;
  return { eye: target.map((v, i) => v + DIR[i] * far), target };
}

/** The same spot from the same distance, at the starting angle. */
export function startAngle(eye, target) {
  const far = Math.hypot(...eye.map((v, i) => v - target[i]));
  return { eye: target.map((v, i) => v + DIR[i] * far), target: [...target] };
}

/** The way the camera faces, in degrees clockwise from north. */
export const headingOf = (eye, target) => ((Math.atan2(target[0] - eye[0], target[1] - eye[1]) * 180) / Math.PI + 360) % 360;

/**
 * `home()` gives the whole-site view; `surfaceAt(x, y)` the ground under a point of the view, as
 * [x, y, z] or null. Returns { center, pivot } for the rest of the page.
 */
export function setupCamera({ controls, camera, instance, host, home, surfaceAt, groundAt = () => null, heightAt = () => null, perFoot = [1, 1], clearance = 0, idle, stopTools = () => {} }) {
  // Never in or under the ground: the camera and what it looks at are lifted together, so tilting on
  // from ground level looks up instead of digging in.
  controls.addEventListener('change', () => {
    const ground = groundAt(camera.position.x, camera.position.y);
    const lift = ground === null ? 0 : ground + clearance - camera.position.z;
    if (lift > 0) { camera.position.z += lift; controls.target.z += lift; camera.updateMatrixWorld(); }
  });
  const eye = () => camera.position.toArray(), target = () => controls.target.toArray();
  const go = (v) => {
    // First let go of what is left of a drag's glide, or it would turn the new view.
    controls.enableDamping = false;
    controls.update();
    camera.position.fromArray(v.eye);
    controls.target.fromArray(v.target);
    controls.update();
    controls.enableDamping = true;
    instance.notifyChange(camera);
  };
  /** Whether you are down on the ground: within 20 feet of what is under you. */
  const onGround = () => {
    const ground = heightAt(camera.position.x, camera.position.y);
    return ground !== null && (camera.position.z - ground) / perFoot[1] < 20;
  };
  /**
   * Puts the turning point on the ground in the middle of the screen (or, with sky there, as far off
   * as the ground at x, y). The picture does not move.
   */
  function pivot(x, y) {
    const p = surfaceAt(host.clientWidth / 2, host.clientHeight / 2) ?? (x === undefined ? null : surfaceAt(x, y));
    if (!p) return;
    const e = eye(), t = target();
    const far = Math.hypot(...t.map((v, i) => v - e[i])), to = Math.hypot(...p.map((v, i) => v - e[i]));
    if (far > 0 && to > 0) { controls.target.fromArray(e.map((v, i) => v + ((t[i] - v) / far) * to)); controls.update(); }
  }
  /** Goes there in a short flight, so you see where you end up. A drag, scroll or key cuts it short. */
  let flight = null;
  const land = () => { cancelAnimationFrame(flight); flight = null; };
  for (const type of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(type, land, { capture: true, passive: true });
  function fly(to) {
    land();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return go(to);
    const from = { eye: eye(), target: target() }, start = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, now - start) / 1100), k = t * t * (3 - 2 * t);
      const mix = (a, b) => a.map((v, i) => v + (b[i] - v) * k);
      go({ eye: mix(from.eye, to.eye), target: mix(from.target, to.target) });
      flight = t < 1 ? requestAnimationFrame(step) : null;
    };
    flight = requestAnimationFrame(step);
  }
  /** Brings a point of the ground to the middle of the screen, at the same angle and distance. */
  function center(p) {
    const e = eye(), t = target();
    go({ eye: e.map((v, i) => v + p[i] - t[i]), target: p });
  }

  const bar = document.createElement('div');
  bar.className = 'cam-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Camera');
  const button = (text, title, props = {}) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, title, ...props });
    b.setAttribute('aria-label', title);
    bar.append(b);
    return b;
  };
  // Held down, these keep going; one press (or Enter) is a step of 10 degrees.
  const hold = (b, action) => {
    let timer = null, frame = null;
    const stop = () => { clearTimeout(timer); cancelAnimationFrame(frame); timer = frame = null; };
    const step = (size) => { const [k, v] = Object.entries(action)[0]; go((onGround() ? lookAround : moveCamera)(eye(), target(), { [k]: v * size })); };
    b.onclick = (e) => { if (e.detail === 0) { if (!onGround()) pivot(); step(1); } }; // keyboard
    b.onpointerdown = (e) => {
      if (e.button !== 0) return;
      b.setPointerCapture(e.pointerId);
      if (!onGround()) pivot();
      step(1);
      timer = setTimeout(() => {
        let last = performance.now();
        const run = (now) => { step(Math.min(now - last, 100) / 170); last = now; frame = requestAnimationFrame(run); };
        frame = requestAnimationFrame(run);
      }, 350);
    };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = stop;
    b.oncontextmenu = (e) => e.preventDefault(); // a long press on a phone
  };
  hold(button('↺', 'Walk around to the left', { className: 'icon' }), { turn: -1 });
  hold(button('↻', 'Walk around to the right', { className: 'icon' }), { turn: 1 });
  hold(button('Lower', 'Lower the camera, to see it from the side'), { tilt: 1 });
  hold(button('Higher', 'Raise the camera, toward straight down'), { tilt: -1 });
  // "Stand at a pile": the next click puts you on the ground there, looking up at the peak.
  const note = Object.assign(document.createElement('div'), { className: 'nav-note' });
  note.setAttribute('role', 'status');
  let picking = false;
  const pick = (on) => {
    picking = on;
    if (on) stopTools();
    stand.setAttribute('aria-pressed', String(on));
    note.textContent = on ? 'Click a pile to stand at the bottom of it. Esc to cancel.' : '';
    host.classList.toggle('cam-picking', on);
  };
  const stand = button('Stand at a pile', 'Click this, then a pile: you stand at the bottom of it, looking up at the peak', { className: 'wide', onclick: () => pick(!picking) });
  stand.setAttribute('aria-pressed', 'false');
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picking) pick(false); });
  let pressed = null;
  host.addEventListener('pointerdown', (e) => { pressed = [e.clientX, e.clientY]; }, true);
  host.addEventListener('click', (e) => {
    if (!picking || e.target.closest('button') || !pressed || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 6) return;
    e.stopPropagation();
    const box = host.getBoundingClientRect();
    const p = surfaceAt(e.clientX - box.left, e.clientY - box.top);
    if (!p) { note.textContent = 'No ground there. Click on a pile.'; return; }
    pick(false);
    fly(standAt(p, eye(), heightAt, ...perFoot));
  }, true);
  button('Reset camera angle', 'Back to the starting angle, facing north. Stays on what you are looking at.', { className: 'wide', onclick: () => { pivot(); go(startAngle(eye(), target())); } });
  button('Whole site', 'Back to the whole site', { onclick: () => go(home()) });

  const compass = document.createElement('button');
  compass.type = 'button';
  compass.className = 'cam-compass';
  compass.title = 'Face north';
  compass.setAttribute('aria-label', 'Face north');
  compass.innerHTML = '<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><g><path d="M20 13 L25 27 L20 24 L15 27 Z" fill="#c4120e"/><text x="20" y="11" text-anchor="middle" font-size="10" font-weight="700" font-family="system-ui, sans-serif" fill="#14171c">N</text></g></svg>';
  compass.onclick = () => { pivot(); go(moveCamera(eye(), target(), { turn: headingOf(eye(), target()) / 10 })); };
  host.append(bar, compass, note);
  // With only sky in view Giro3D has nothing to set the near and far planes by, and the camera can no
  // longer turn a spot on screen into a direction: zooming at the cursor would lose the camera.
  instance.addEventListener('after-render', () => {
    if (camera.near < camera.far && camera.projectionMatrixInverse.elements.every(Number.isFinite)) return;
    camera.near = Math.max(1e-3, clearance / 50);
    camera.far = camera.near * 1e6;
    camera.updateProjectionMatrix();
  });
  const needle = compass.querySelector('g');
  instance.addEventListener('after-render', () => needle.setAttribute('transform', `rotate(${-headingOf(eye(), target())} 20 20)`));

  // On the ground: the elevation of what is in the middle, once the view holds still.
  const spot = document.createElement('div');
  spot.className = 'cam-spot';
  spot.hidden = true;
  spot.append(document.createElement('i'), document.createElement('span'));
  host.append(spot);
  const read = () => {
    const p = surfaceAt(host.clientWidth / 2, host.clientHeight / 2);
    const ft = (z) => (z / perFoot[1]).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const above = p ? p[2] - heightAt(camera.position.x, camera.position.y) : 0;
    spot.lastChild.textContent = p ? `Elevation ${ft(p[2])} ft · ${ft(Math.abs(above))} ft ${above < 0 ? 'below' : 'above'} the ground here` : '';
  };
  let settle = null, moved = 0;
  controls.addEventListener('change', () => {
    clearTimeout(settle);
    moved = Date.now();
    if (!onGround()) { spot.hidden = true; return; }
    spot.hidden = false;
    settle = setTimeout(read, 180);
  });
  // Finer ground keeps arriving after you stop: read again for a while.
  setInterval(() => { if (!spot.hidden && Date.now() - moved > 900 && Date.now() - moved < 20_000) read(); }, 1000);

  // A plain double-click brings that spot to the middle (not while a measuring tool is out).
  instance.domElement.addEventListener('dblclick', (e) => {
    if (!idle()) return;
    const box = host.getBoundingClientRect();
    const p = surfaceAt(e.clientX - box.left, e.clientY - box.top);
    if (p) center(p);
  });
  return { pivot, go, bar, onGround };
}
