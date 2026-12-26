// Moving around the maps the way Virtual Surveyor does, so pilots who work in it feel at home:
//   drag                      pan                 arrow keys            pan
//   scroll wheel              zoom at the cursor  + and -               zoom at the center
//   hold the wheel and drag   turn                Shift + ← →           turn
//   R                         turn with a plain drag, for a mouse or trackpad with no wheel
// The 2D map looks straight down, so it turns but does not tilt. The 3D view is for looking at things
// from all sides, so there a plain drag spins and tilts (setupNav3d). The directions in the side panel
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

/**
 * The 3D view: `controls` is three.js's MapControls, `MOUSE` and `TOUCH` its actions. A plain drag
 * turns and tilts the view round the middle of the screen, marked by a ring; the Rotate / Move
 * switch (or R) makes it slide the view instead. The right button, or Shift, does the other one.
 */
export function setupNav3d({ controls, camera, target, bar, MOUSE, TOUCH, beforeTurn = () => {} }) {
  let turning = false; // one pivot per run of key presses
  window.addEventListener('keyup', () => { turning = false; });
  controls.zoomToCursor = true;

  const ring = document.createElement('div');
  ring.className = 'cam-ring';
  ring.hidden = true;
  target.append(ring);

  const group = document.createElement('div');
  group.className = 'cam-modes';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'What a drag does');
  let rotate = true;
  const set = (on) => {
    rotate = on;
    const [a, b] = on ? [MOUSE.ROTATE, MOUSE.PAN] : [MOUSE.PAN, MOUSE.ROTATE];
    controls.mouseButtons = { LEFT: a, MIDDLE: MOUSE.ROTATE, RIGHT: b };
    controls.touches = on ? { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN } : { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE };
    [...group.children].forEach((el, i) => el.setAttribute('aria-pressed', String((i === 0) === on)));
  };
  for (const [name, on, title] of [['Rotate', true, 'A drag spins and tilts the view'], ['Move', false, 'A drag slides the view across the site']])
    group.append(Object.assign(document.createElement('button'), { type: 'button', textContent: name, title, onclick: () => set(on) }));
  set(true);
  bar.prepend(group);

  target.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true);
  let fingers = 0;
  target.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    let turns;
    if (e.pointerType === 'touch') turns = ++fingers === 1 ? rotate : !rotate;
    else turns = e.button === 1 || rotate === ((e.button === 0) !== (e.shiftKey || e.ctrlKey || e.metaKey));
    if (turns && (fingers < 2)) beforeTurn();
    ring.hidden = !turns;
  }, true);
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, (e) => { if (e.pointerType === 'touch') fingers = Math.max(0, fingers - 1); if (!fingers) ring.hidden = true; }, true);
  onKeys((a) => {
    if (a.mode) return set(!rotate);
    if ((a.turn || a.tilt) && !turning) { beforeTurn(); turning = true; }
    const next = moveCamera(camera.position.toArray(), controls.target.toArray(), a);
    camera.position.fromArray(next.eye);
    controls.target.fromArray(next.target);
    controls.update();
  });
}

/** The directions for each kind of device: [what, how, keys]. */
export function navHelp(device, three) {
  const press = device === 'mac' ? 'Press the trackpad and drag' : 'Hold the left mouse button and drag';
  const zoom = {
    phone: 'Pinch with two fingers',
    mac: 'Spread two fingers to zoom in, pinch to zoom out',
    windows: 'Scroll forward to zoom in, back to zoom out. Touchpad: spread or pinch two fingers',
  }[device];
  const key = (k) => (device === 'phone' ? [] : [k]);
  if (three) {
    const other = device === 'phone' ? 'slide two fingers together' : device === 'mac' ? 'hold Shift while you drag' : 'drag with the right button';
    return [
      ['Spin and tilt', `${device === 'phone' ? 'Drag with one finger' : press}. Left and right spins, up and down tilts`, ...key('Shift + arrow keys')],
      ['Zoom', zoom, ...key('+ and −')],
      ['Move', `Choose “Move” at the bottom, or ${other}`, ...key('Arrow keys')],
      ['Go to a pile', `${device === 'phone' ? 'Double-tap' : 'Double-click'} it to bring it to the middle, then spin around it`],
      ['Lost?', '“Reset camera angle” at the bottom puts the angle back. “Whole site” shows everything'],
    ];
  }
  return [
    ['Move', device === 'phone' ? 'Drag with one finger' : press, ...key('Arrow keys')],
    ['Zoom', zoom, ...key('+ and −')],
    ['Turn', { phone: 'Twist two fingers', mac: 'Press R, then press and drag left or right. Press R again to stop', windows: 'Hold the scroll wheel down and drag left or right. Touchpad: press R, then drag' }[device], ...key('Shift + ← →')],
  ];
}

/** Which directions to open on: this device's own. */
export const deviceOf = ({ touch, platform }) => (touch ? 'phone' : /mac/i.test(platform) ? 'mac' : 'windows');

/** The directions at the top of the side panel. Open until the person closes them; remembered. */
export function setupNavHelp(panel, three) {
  const KEY = 'topflight-nav-help';
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch {}
  const body = el('div');
  const tabs = el('div', { className: 'nav-tabs' });
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Directions for');
  const show = (device) => {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.device === device));
    const list = el('dl');
    for (const [what, how, keys] of navHelp(device, three))
      list.append(el('dt', { textContent: what }), el('dd', { textContent: how }, ...(keys ? [el('span', { textContent: `Keyboard: ${keys}` })] : [])));
    body.replaceChildren(list, el('p', { textContent: three ? 'The round N button at the top left faces north again.' : 'Turned the map? Click the arrow at the map’s top left to put north up again.' }));
  };
  for (const [device, name] of [['mac', 'MacBook'], ['windows', 'Windows'], ['phone', 'Phone']]) {
    const b = el('button', { type: 'button', textContent: name, onclick: () => show(device) });
    b.dataset.device = device;
    tabs.append(b);
  }
  show(deviceOf({ touch: matchMedia('(pointer: coarse)').matches, platform: navigator.userAgentData?.platform ?? navigator.platform ?? '' }));
  const box = el('details', { className: 'nav-help', open: saved !== 'closed' }, el('summary', { textContent: 'How to navigate' }), tabs, body);
  box.ontoggle = () => { try { localStorage.setItem(KEY, box.open ? 'open' : 'closed'); } catch {} };
  panel.prepend(box);
}
