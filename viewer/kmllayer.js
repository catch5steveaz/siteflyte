// A KML or KMZ on the 2D map: its pins, lines and areas (read by kml.js at upload), drawn as one
// OpenLayers layer in its own colors, so one slider fades all of it. Also its shapes for 3D (kml3d.js).
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import LineString from 'ol/geom/LineString.js';
import Polygon from 'ol/geom/Polygon.js';
import { fromLonLat, transformExtent } from 'ol/proj.js';
import { Style, Stroke, Fill, Text, Icon, Circle as CircleStyle } from 'ol/style.js';
import { fetchMapFile } from './kml.js';
import { controlSvg } from './control.js';

const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const cache = {};
const once = (key, make) => (cache[key] ??= make());

/** The shape's own look, without its name. */
export function shapeStyle(item) {
  if (item.sym) return once(`s${item.sym}`, () => new Style({ zIndex: 3, image: new Icon({ src: controlSvg(item.sym), declutterMode: 'none' }) }));
  if (item.t === 'point') return once(`p${item.color}${item.alpha}`, () => new Style({
    zIndex: 3,
    image: new CircleStyle({ radius: 6, declutterMode: 'none', fill: new Fill({ color: rgba(item.color, item.alpha) }), stroke: new Stroke({ color: rgba('#ffffff', item.alpha), width: 2 }) }),
  }));
  const stroke = item.width > 0 && item.alpha > 0 ? new Stroke({ color: rgba(item.color, item.alpha), width: Math.max(1.5, item.width) }) : undefined;
  if (item.t === 'line') return once(`l${item.color}${item.alpha}${item.width}`, () => new Style({ zIndex: 2, stroke }));
  return once(`a${item.color}${item.alpha}${item.width}${item.fill}${item.fillAlpha}`, () => new Style({ zIndex: 1, stroke, fill: new Fill({ color: rgba(item.fill, item.fillAlpha) }) }));
}
const named = (item) => once(`t${item.sym ?? item.t}${item.name}`, () => new Style({
  zIndex: 4,
  text: new Text({
    text: item.name,
    font: '600 12px system-ui, sans-serif',
    ...(item.t === 'point' ? { offsetY: item.sym ? 22 : 15 } : item.t === 'line' ? { placement: 'line', textBaseline: 'bottom' } : { overflow: false }),
    fill: new Fill({ color: '#ffffff' }),
    stroke: new Stroke({ color: 'rgba(0,0,0,0.75)', width: 3 }),
  }),
}));

const pairs = (c, to) => {
  const out = [];
  for (let i = 0; i < c.length; i += 2) out.push(to([c[i], c[i + 1]]));
  return out;
};
/** One feature per shape, its corners put through `to` ([lon, lat] → the view's own coordinates). */
export function shapesOf(file, to) {
  const out = [];
  for (const l of file.layers) for (const item of l.items) {
    const geometry = item.t === 'point' ? new Point(to(item.c)) : item.t === 'line' ? new LineString(pairs(item.c, to)) : new Polygon(item.c.map((r) => pairs(r, to)));
    out.push(new Feature({ geometry, layer: l.name, item }));
  }
  return out;
}

/** The layer for one KML plan `o`; `hidden` is the set of its folders switched off. */
export function mapFileLayer(o, dataBase, hidden) {
  const source = new VectorSource();
  const layer = new VectorLayer({
    source,
    declutter: true, // names never pile up; the pins are always drawn
    style: (f) => {
      if (hidden.has(f.get('layer'))) return null;
      const item = f.get('item');
      return item.name ? [shapeStyle(item), named(item)] : shapeStyle(item);
    },
  });
  layer.extent = () => transformExtent(o.drawing.bbox, 'EPSG:4326', 'EPSG:3857');
  layer.ready = fetchMapFile(`${dataBase}/overlays`, o.id)
    .then((file) => { source.addFeatures(shapesOf(file, (p) => fromLonLat(p))); })
    .catch((e) => { layer.failed = true; console.error('map file', e); });
  return layer;
}
