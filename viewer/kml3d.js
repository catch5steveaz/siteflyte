// KML and KMZ files in the 3D view: lines and areas laid over the ground like paint, pins as name
// tags standing at their spot. The same show/hide and opacity as in 2D (planprefs.js). Loaded only
// when the site has such a file.
import ColorLayer from '@giro3d/giro3d/core/layer/ColorLayer.js';
import VectorSource from '@giro3d/giro3d/sources/VectorSource.js';
import { Vector3 } from 'three';
import proj4 from 'proj4';
import { fetchMapFile } from './kml.js';
import { controlSvg } from './control.js';
import { shapesOf, shapeStyle } from './kmllayer.js';
import { hiddenFolders, planOpacity, planShown } from './planprefs.js';

const MAX_TAGS = 400; // per file

/** Shows `files` (the site's KML overlays) on every surface in `sets`, with a row for each in `list`. */
export async function setupKml3d({ instance, sets, siteDef, dataBase, files, list, section, heightAt }) {
  const P = proj4(siteDef.proj4);
  const to = (p) => P.forward(p);
  const host = document.createElement('div');
  host.className = 'm3-labels';
  instance.domElement.parentElement.append(host);
  const tags = []; // { el, at: [x, y, z], file }
  const terrains = [];
  for (const s of sets) if (s.surface) await s.surface.then(() => terrains.push(s.terrain)).catch(() => {});
  if (!terrains.length) return;
  section.hidden = false;

  for (const o of files) {
    const shown = planShown(o.id), fade = planOpacity(o.id, o.opacity);
    const row = document.createElement('div');
    row.className = 'plan-row';
    const label = document.createElement('label');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: shown.get() });
    label.append(box, ` ${o.name || 'KML'}`);
    const controls = document.createElement('div');
    controls.className = 'plan-controls';
    const slider = Object.assign(document.createElement('input'), { type: 'range', min: '10', max: '100', step: '5' });
    slider.value = String(fade.get());
    slider.setAttribute('aria-label', `Opacity of ${o.name || 'the KML'}`);
    const pct = document.createElement('span');
    pct.className = 'plan-pct';
    controls.append(slider, pct);
    row.append(label, controls);
    list.append(row);

    let file;
    try { file = await fetchMapFile(`${dataBase}/overlays`, o.id); } catch (e) {
      console.error('map file', e);
      row.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'This file could not be loaded.' }));
      continue;
    }
    const hidden = hiddenFolders(o);
    file.layers = file.layers.filter((l) => !hidden.has(l.name));
    const layers = [];
    for (const { map, extent: [w, s, e, n] } of terrains) {
      const shapes = shapesOf(file, to).filter((f) => {
        const [x0, y0, x1, y1] = f.getGeometry().getExtent();
        return f.get('item').t !== 'point' && x1 >= w && x0 <= e && y1 >= s && y0 <= n;
      });
      if (!shapes.length) continue;
      const layer = new ColorLayer({
        name: `kml-${o.id}`,
        extent: map.extent,
        source: new VectorSource({ data: shapes, style: (f) => shapeStyle(f.get('item')) }),
      });
      await map.addLayer(layer);
      layers.push([map, layer]);
    }
    const inside = ([x, y]) => terrains.some(({ extent: [w, s, e, n] }) => x >= w && x <= e && y >= s && y <= n);
    const mine = [];
    for (const l of file.layers) for (const item of l.items) {
      if (item.t !== 'point' || mine.length >= MAX_TAGS) continue;
      const at = to(item.c);
      if (!inside(at)) continue;
      const el = document.createElement('div');
      el.className = 'kml-tag';
      el.style.setProperty('--pin', item.color);
      el.textContent = item.name;
      if (item.sym) { el.classList.add('control'); el.style.setProperty('--img', `url("${controlSvg(item.sym)}")`); }
      host.append(el);
      mine.push({ el, at, z: null });
    }
    tags.push(...mine);
    const apply = () => {
      pct.textContent = `${slider.value}%`;
      for (const [map, layer] of layers) { layer.visible = box.checked; layer.opacity = Number(slider.value) / 100; instance.notifyChange(map); }
      for (const t of mine) { t.off = !box.checked; t.el.style.opacity = String(Number(slider.value) / 100); }
      instance.notifyChange();
    };
    box.onchange = () => { shown.set(box.checked); apply(); };
    slider.oninput = () => { fade.set(slider.value); apply(); };
    apply();
  }

  // Heights sharpen as finer ground loads, so they are looked up again now and then.
  let looked = 0;
  const v = new Vector3();
  instance.addEventListener('after-render', () => {
    const now = performance.now(), again = now - looked > 1500;
    if (again) looked = now;
    const cam = instance.view.camera, w = instance.domElement.clientWidth, h = instance.domElement.clientHeight;
    for (const t of tags) {
      if (t.off) { t.el.hidden = true; continue; }
      if (t.z === null || again) t.z = heightAt(t.at[0], t.at[1]) ?? t.z;
      if (t.z === null) { t.el.hidden = true; continue; }
      v.set(t.at[0], t.at[1], t.z).project(cam);
      t.el.hidden = v.z > 1 || v.z < -1;
      if (!t.el.hidden) t.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  });
}
