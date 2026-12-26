// Moving around the maps the way Virtual Surveyor does, so pilots who work in it feel at home:
//   drag                      pan                 arrow keys            pan
//   scroll wheel              zoom at the cursor  + and -               zoom at the center
//   hold the wheel and drag   turn (and tilt)     Shift + arrow keys    turn (and tilt)
//   R                         turn with a plain drag, for a mouse or trackpad with no wheel
// The 2D map looks straight down, so it turns but does not tilt. The directions in the side panel
// (setupNavHelp) say the same in words.
import Rotate from 'ol/control/Rotate.js';

const TURN = Math.PI / 18; // one key press: 10 degrees
const PAN_PX = 128;

/**
 * What a key press asks for: { pan: [right, forward] }, { turn: 1 left | -1 right },
 * { tilt: 1 up | -1 down }, { zoom: 1 in | -1 out }, { mode: true } for R, or null.
 */
export function keyAction(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null; // the browser's own shortcuts
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (arrow) return !e.shiftKey ? { pan: arrow } : arrow[0] ? { turn: -arrow[0] } : { tilt: arrow[1] };
  if (e.key === '+' || e.key === '=') return { zoom: 1 };
  if (e.key === '-' || e.key === '_') return { zoom: -1 };
  if (e.key === 'r' || e.key === 'R') return { mode: true };
  return null;
}

/** Calls `act` with each navigation key, unless the person is typing or in a control or dialog. */
function onKeys(act) {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable], [role=radiogroup], [role=slider]')) return;
    const a = keyAction(e);
    if (!a || (a.mode && e.repeat)) return;
    if (act(a) !== false) e.preventDefault();
  });
}

/** R switches "drag turns the map" on and off; Escape switches it off. A note over the map says so. */
function rotateMode(target, words, changed = () => {}) {
  const note = document.createElement('div');
  note.className = 'nav-note';
  note.setAttribute('role', 'status');
  target.append(note);
  const mode = { on: false, set(on) {
    mode.on = on;
    note.textContent = on ? words : '';
    target.classList.toggle('nav-turning', on);
    changed(on);
  } };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode.on) mode.set(false); });
  return mode;
}

/** The 2D map (OpenLayers). Its own drag to pan and wheel to zoom at the cursor already match. */
export function setupNav2d(map) {
  const target = map.getTargetElement();
  const view = () => map.getView();
  map.addControl(new Rotate({ label: '↑', tipLabel: 'Turn north up again' })); // shows only while the map is turned
  const mode = rotateMode(target, 'Drag to turn the map. Press R or Esc when done.');

  // Before OpenLayers and the drawing tools see it, so turning the map never adds a point.
  let drag = null;
  const starts = (e) => e.pointerType !== 'touch' && !e.target.closest('button, a, .swipe-handle') && (e.button === 1 || (mode.on && e.button === 0));
  target.addEventListener('pointerdown', (e) => {
    if (!starts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    view().cancelAnimations();
    drag = { id: e.pointerId, x: e.clientX, from: view().getRotation() };
    target.setPointerCapture(e.pointerId);
  }, true);
  // The middle button would start the browser's own scrolling.
  target.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true);
  target.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    e.stopPropagation();
    view().setRotation(drag.from - (2 * Math.PI * (e.clientX - drag.x)) / target.clientHeight);
  }, true);
  const end = (e) => { if (e.pointerId === drag?.id) { e.stopPropagation(); drag = null; } };
  target.addEventListener('pointerup', end, true);
  target.addEventListener('pointercancel', end, true);

  onKeys((a) => {
    const v = view();
    if (a.mode) return mode.set(!mode.on);
    if (a.tilt) return false;
    if (v.getAnimating()) v.cancelAnimations();
    if (a.zoom) v.animate({ zoom: v.getConstrainedZoom(v.getZoom() + a.zoom * 0.5), duration: 120 });
    if (a.turn) v.animate({ rotation: v.getRotation() + a.turn * TURN, duration: 120 });
    if (a.pan) {
      const [r, rot] = [v.getResolution() * PAN_PX, v.getRotation()];
      const [x, y] = [a.pan[0] * r, a.pan[1] * r];
      const c = v.getCenter();
      v.animate({ center: [c[0] + x * Math.cos(rot) - y * Math.sin(rot), c[1] + x * Math.sin(rot) + y * Math.cos(rot)], duration: 100 });
    }
  });
}

/** [dx, dy] turned by `angle` counterclockwise. */
const turned = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/**
 * Where a key puts the 3D camera: `eye` and `target` are [x, y, z] with z up. Pure, for the tests.
 * Turning and tilting go round the target; tilting stops short of straight down and of the ground.
 */
export function moveCamera(eye, target, a) {
  let [dx, dy, dz] = eye.map((v, i) => v - target[i]);
  const flat = Math.hypot(dx, dy);
  const far = Math.hypot(flat, dz);
  if (a.pan) {
    const step = far * 0.12;
    // Forward is away from the camera, on the ground. Looking straight down, forward is north.
    const [fx, fy] = flat > far * 1e-6 ? [-dx / flat, -dy / flat] : [0, 1];
    const [mx, my] = [(fx * a.pan[1] + fy * a.pan[0]) * step, (fy * a.pan[1] - fx * a.pan[0]) * step];
    return { eye: [eye[0] + mx, eye[1] + my, eye[2]], target: [target[0] + mx, target[1] + my, target[2]] };
  }
  if (a.zoom) { const k = a.zoom > 0 ? 0.8 : 1.25; [dx, dy, dz] = [dx * k, dy * k, dz * k]; }
  if (a.turn) [dx, dy] = turned(dx, dy, a.turn * TURN);
  if (a.tilt) {
    // "Up" raises the view toward the horizon.
    const now = Math.atan2(flat, dz);
    const next = Math.min(Math.PI / 2 - 0.02, Math.max(0.01, now + a.tilt * TURN));
    const [ux, uy] = flat > far * 1e-6 ? [dx / flat, dy / flat] : [0, -1];
    [dx, dy, dz] = [ux * Math.sin(next) * far, uy * Math.sin(next) * far, Math.cos(next) * far];
  }
  return { eye: [target[0] + dx, target[1] + dy, target[2] + dz], target: [...target] };
}

/** The 3D view: `controls` is three.js's MapControls, `MOUSE` its button actions. */
export function setupNav3d({ controls, camera, target, MOUSE }) {
  controls.zoomToCursor = true;
  controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.ROTATE };
  const mode = rotateMode(target, 'Drag to turn and tilt the view. Press R or Esc when done.', (on) => {
    controls.mouseButtons.LEFT = on ? MOUSE.ROTATE : MOUSE.PAN;
  });
  target.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true);
  onKeys((a) => {
    if (a.mode) return mode.set(!mode.on);
    const next = moveCamera(camera.position.toArray(), controls.target.toArray(), a);
    camera.position.fromArray(next.eye);
    controls.target.fromArray(next.target);
    controls.update();
  });
}

const MOUSE_HELP = (three) => [
  ['Move', 'Hold the left button and drag', 'Arrow keys'],
  ['Zoom', 'Scroll forward to zoom in, back to zoom out', '+ and −'],
  [three ? 'Turn and tilt' : 'Turn', `Hold the scroll wheel down and drag${three ? '' : ' left or right'}`, three ? 'Shift + arrow keys' : 'Shift + ← →'],
  ['No scroll wheel?', `Press R, then drag to turn${three ? ' and tilt' : ''}. Press R again to stop`],
];
const TOUCH_HELP = (three) => [
  ['Move', 'Drag with one finger'],
  ['Zoom', 'Pinch with two fingers'],
  three ? ['Turn and tilt', 'Slide two fingers together'] : ['Turn', 'Twist two fingers'],
];

/** The directions at the top of the side panel. Open until the person closes them; remembered. */
export function setupNavHelp(panel, three) {
  const KEY = 'topflight-nav-help';
  const box = document.createElement('details');
  box.className = 'nav-help';
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch {}
  box.open = saved !== 'closed';
  const title = document.createElement('summary');
  title.textContent = 'How to navigate';
  const list = document.createElement('dl');
  for (const [what, how, keys] of (matchMedia('(pointer: coarse)').matches ? TOUCH_HELP : MOUSE_HELP)(three)) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = what;
    dd.textContent = how;
    if (keys) {
      const k = document.createElement('span');
      k.textContent = `Keyboard: ${keys}`;
      dd.append(k);
    }
    list.append(dt, dd);
  }
  if (!three) {
    const p = document.createElement('p');
    p.textContent = 'Turned the map? Click the arrow at the map’s top left to put north up again.';
    box.append(title, list, p);
  } else box.append(title, list);
  box.ontoggle = () => { try { localStorage.setItem(KEY, box.open ? 'open' : 'closed'); } catch {} };
  panel.prepend(box);
}
