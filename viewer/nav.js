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
const KEY_MS = 170; // in 3D: how long one step of a key takes

/**
 * What a key press asks for: { pan: [right, forward] }, { turn: 1 left | -1 right },
 * { tilt: 1 up | -1 down }, { zoom: 1 in | -1 out }, { mode: true } for R, or null.
 */
export function keyAction(e, three = null) {
  const only3d = three && keyAction3d(e, three.mac);
  if (only3d) return only3d;
  if (e.ctrlKey || e.metaKey || e.altKey) return null; // the browser's own shortcuts
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (arrow) return !e.shiftKey ? { pan: arrow } : arrow[0] ? { turn: -arrow[0] } : { tilt: arrow[1] };
  if (e.key === '+' || e.key === '=') return { zoom: 1 };
  if (e.key === '-' || e.key === '_') return { zoom: -1 };
  if (e.key === 'r' || e.key === 'R') return { mode: true };
  return null;
}

/**
 * The 3D view's extra keys: W A S D slide the view; on a Mac also Option + arrows (slide), Option +
 * Shift + arrows (spin and tilt) and Command + plus, minus and 0 (zoom in, out, whole site). Not on
 * Windows, where Alt + left arrow is the browser's Back.
 */
function keyAction3d(e, mac) {
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const wasd = { w: [0, 1], a: [-1, 0], s: [0, -1], d: [1, 0] }[e.key.toLowerCase()];
  if (wasd && plain && !e.shiftKey) return { pan: wasd };
  if (e.key === '0' && plain) return { home: true };
  if (!mac || e.ctrlKey) return null;
  if (e.altKey && !e.metaKey && e.key.startsWith('Arrow')) return keyAction({ key: e.key, shiftKey: e.shiftKey });
  if (e.metaKey && !e.altKey && ['+', '=', '-', '_'].includes(e.key)) return keyAction({ key: e.key });
  if (e.metaKey && !e.altKey && e.key === '0') return { home: true };
  return null;
}

/** Calls `act` with each navigation key, unless the person is typing or in a control or dialog. */
function onKeys(act, three = null) {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable], [role=radiogroup], [role=slider]')) return;
    const a = keyAction(e, three);
    if (!a || (a.mode && e.repeat)) return;
    if (act(a, e) !== false) e.preventDefault();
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

/** Turning and tilting on the spot, like turning your head: the camera stays, what it looks at moves. */
export function lookAround(eye, target, a) {
  const next = moveCamera(eye, target, a);
  return { eye: [...eye], target: next.target.map((v, i) => v + eye[i] - next.eye[i]) };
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

// From straight down: 90 degrees is level with the ground, and more looks up at a pile.
export const MAX_TILT = (130 * Math.PI) / 180;
const LOW = (65 * Math.PI) / 180;
const tiltOf = (eye, target) => Math.atan2(Math.hypot(eye[0] - target[0], eye[1] - target[1]), eye[2] - target[2]);

/** [dx, dy] turned by `angle` counterclockwise. */
const turned = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/**
 * Where a key puts the 3D camera: `eye` and `target` are [x, y, z] with z up. Pure, for the tests.
 * Turning and tilting go round the target; tilting stops short of straight down and just past level.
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
  if (a.rise) {
    const up = far * 0.12 * a.rise;
    return { eye: [eye[0], eye[1], eye[2] + up], target: [target[0], target[1], target[2] + up] };
  }
  if (a.zoom) { const k = 0.8 ** a.zoom; [dx, dy, dz] = [dx * k, dy * k, dz * k]; }
  if (a.turn) [dx, dy] = turned(dx, dy, a.turn * TURN);
  if (a.tilt) {
    // "Up" raises the view toward the horizon.
    const now = Math.atan2(flat, dz);
    const next = Math.min(MAX_TILT, Math.max(0.01, now + a.tilt * TURN));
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
export function setupNav3d({ controls, camera, target, bar, go, goHome, MOUSE, TOUCH, beforeTurn = () => {}, onGround = () => false }) {
  // From above, sliding the view goes across the site. Seen from the side, up and down go up and
  // down, and zooming goes straight at the cursor instead of tipping toward the ground.
  const low = () => tiltOf(camera.position.toArray(), controls.target.toArray()) > LOW;
  const setPan = () => { controls.screenSpacePanning = low(); };
  let wheel = 0;
  target.addEventListener('wheel', (e) => {
    // Zooming closes in on the turning point and stops there, so each go gets a fresh one.
    if (e.timeStamp - wheel > 250) { const b = target.getBoundingClientRect(); beforeTurn(e.clientX - b.left, e.clientY - b.top); }
    wheel = e.timeStamp;
    setPan();
  }, { capture: true, passive: true });
  controls.zoomToCursor = true;

  const ring = document.createElement('div');
  ring.className = 'cam-ring';
  ring.hidden = true;
  target.append(ring);
  target.classList.add('cam-grab');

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
  let head = null; // the drag that looks around
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== head?.id) return;
    const by = Math.PI / target.clientHeight / TURN;
    const [dx, dy] = [(e.clientX - head.x) * by, (e.clientY - head.y) * by];
    [head.x, head.y] = [e.clientX, e.clientY];
    const at = lookAround(camera.position.toArray(), controls.target.toArray(), { turn: -dx });
    go(lookAround(at.eye, at.target, { tilt: -dy }));
  }, true);
  target.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    let turns;
    if (e.pointerType === 'touch') turns = ++fingers === 1 ? rotate : !rotate;
    else turns = e.button === 1 || rotate === ((e.button === 0) !== (e.shiftKey || e.ctrlKey || e.metaKey));
    // At ground level a drag looks around from where you stand; higher up it swings round a point.
    const look = turns && fingers < 2 && onGround();
    controls.enableRotate = !look;
    if (look) head = { id: e.pointerId, x: e.clientX, y: e.clientY };
    else if (fingers > 1) head = null;
    if (turns && fingers < 2 && !look) beforeTurn();
    setPan();
    ring.hidden = !turns || look;
  }, true);
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, (e) => { if (e.pointerId === head?.id) head = null; if (e.pointerType === 'touch') fingers = Math.max(0, fingers - 1); if (!fingers) ring.hidden = true; }, true);
  // Keys glide for as long as they are held; a tap is one step.
  const down = new Map(); // key code -> { a, done, held }
  let frame = null, last = 0;
  const run = (now) => {
    const size = Math.min(now - last, 100) / KEY_MS;
    last = now;
    let at = { eye: camera.position.toArray(), target: controls.target.toArray() };
    for (const [code, k] of down) {
      const part = k.held ? size : Math.min(size, 1 - k.done);
      if (part > 0) {
        let [what, v] = Object.entries(k.a)[0];
        if (what === 'pan' && k.arrow && v[1] && tiltOf(at.eye, at.target) > LOW) [what, v] = ['rise', v[1]];
        const move = (what === 'turn' || what === 'tilt') && onGround() ? lookAround : moveCamera;
        at = move(at.eye, at.target, { [what]: Array.isArray(v) ? v.map((n) => n * part) : v * part });
        k.done += part;
      }
      if (!k.held && k.done >= 1) down.delete(code);
    }
    go(at);
    frame = down.size ? requestAnimationFrame(run) : null;
  };
  const letGo = (code) => { for (const [c, k] of down) if (code === undefined || c === code) k.held = false; };
  window.addEventListener('keyup', (e) => letGo(e.key === 'Meta' || e.key === 'Alt' ? undefined : e.code));
  window.addEventListener('blur', () => letGo());
  onKeys((a, e) => {
    if (a.mode) return set(!rotate);
    if (a.home) return goHome();
    const turns = (k) => k.a.turn || k.a.tilt;
    if (turns({ a }) && ![...down.values()].some(turns) && !onGround()) beforeTurn();
    // A Mac never says when a key let go while Command is down, so those are a step at a time.
    const was = down.get(e.code);
    if (was?.held && Object.keys(was.a)[0] === Object.keys(a)[0]) return;
    down.set(e.code, { a, done: 0, held: !e.metaKey, arrow: e.key.startsWith('Arrow') });
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(run); }
  }, { mac: isMac() });
}

/** Whether this is a Mac (or an iPad with a keyboard). */
const isMac = () => /mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');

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
    const other = device === 'phone' ? 'slide two fingers together' : device === 'mac' ? 'press the trackpad with two fingers and drag' : 'drag with the right button';
    const keys = device === 'mac'
      ? { spin: 'Option + Shift + arrow keys', zoom: 'Command + plus or minus', move: 'Option + arrow keys, or W A S D', all: 'Command + 0' }
      : { spin: 'Shift + arrow keys', zoom: '+ and −', move: 'Arrow keys, or W A S D', all: '0' };
    return [
      ['Spin and tilt', `${device === 'phone' ? 'Drag with one finger' : press}. Left and right spins, up and down tilts`, ...key(keys.spin)],
      ['Zoom', device === 'mac' ? 'Slide two fingers up or down, or pinch' : zoom, ...key(keys.zoom)],
      ['Move', `Choose “Move” at the bottom, or ${other}. From the side, up and down raise and lower you`, ...key(keys.move)],
      ['Look around from the ground', 'Zoom in until you are at the ground, then drag up to look up, and left or right to look around. The elevation of what is in the middle is shown'],
      ['Stand at a pile', 'Click “Stand at a pile” at the bottom, then click the pile. You are put on the ground at its foot, looking up at the peak'],
      ['Go to a pile', `${device === 'phone' ? 'Double-tap' : 'Double-click'} it to bring it to the middle, then spin around it`],
      ['Lost?', '“Reset camera angle” at the bottom puts the angle back. “Whole site” shows everything', ...key(keys.all)],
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
