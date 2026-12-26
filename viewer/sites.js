// A company's share link: every site of that company on a map and as cards, each with its map, photos
// and reports. ?data=/c/<token>; the list is /c/<token>/company.json (src/server/companies.ts).
import 'ol/ol.css';
import OlMap from 'ol/Map.js';
import View from 'ol/View.js';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import OSM from 'ol/source/OSM.js';
import VectorSource from 'ol/source/Vector.js';
import { fromLonLat } from 'ol/proj.js';
import { Icon, Style, Fill, Text } from 'ol/style.js';
import { pinSvg } from './marks.js';
import { dayOf, reportRow } from './reportlist.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const base = /^\/c\/[A-Za-z0-9_-]+$/.exec(new URLSearchParams(location.search).get('data') ?? '')?.[0];

let company;
try {
  if (!base) throw new Error('no link');
  const res = await fetch(`${base}/company.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  company = await res.json();
} catch (e) {
  $('company').textContent = 'This link is not working';
  $('summary').textContent = 'It may have been turned off or run out. Ask Top Flight Aerial for a new one.';
  throw e;
}
const { sites } = company;
if (/^https:\/\//.test(company.sourceUrl)) document.querySelector('.statusbar').append(el('a', { className: 'source-link', href: company.sourceUrl, target: '_blank', rel: 'noopener noreferrer', textContent: 'Source code', title: 'Based on SiteFlyte, open-source software (AGPL-3.0)' }));
$('company').textContent = company.name;
document.title = `${company.name} · Top Flight Aerial`;
$('summary').textContent = sites.length ? `${plural(sites.length, 'site')}. Open one to see its map, photos and measurements.` : 'No sites yet.';

const cards = new Map();
function card(s) {
  const data = `${base}/${s.code}/data`;
  const page = (name) => `./${name}.html?data=${data}`;
  const main = s.flights ? page('map') : s.photos ? page('photos') : null;
  const thumb = el(main ? 'a' : 'div', { className: 'lp-thumb', ...(main && { href: main, ariaLabel: `Open ${s.name}` }) }, s.flights ? '' : s.photos ? plural(s.photos, 'photo') : 'Nothing here yet');
  if (s.latest) {
    const img = el('img', { alt: '', loading: 'lazy', src: `${data}/${s.latest.dir}/thumb.jpg` });
    img.onerror = () => img.replaceWith('Map');
    thumb.append(img);
  }
  const facts = [s.latest && `Latest map ${dayOf(s.latest.date)}`, s.flights > 1 && plural(s.flights, 'map date')].filter(Boolean).join(' · ');
  const row = (r) => reportRow(data, r);
  const more = s.reports.slice(3);
  const box = el('article', { className: 'lp-card' }, thumb, el('div', { className: 'lp-body' },
    el('h2', { textContent: s.name }),
    s.place && el('p', { textContent: s.place }),
    facts && el('p', { textContent: facts }),
    main && el('div', { className: 'lp-actions' },
      s.flights > 0 && el('a', { className: 'lp-btn primary', href: page('map'), textContent: 'Open map' }),
      s.photos > 0 && el('a', { className: `lp-btn${s.flights ? '' : ' primary'}`, href: page('photos'), textContent: `Photos (${s.photos})` })),
    s.reports.length > 0 && el('section', { className: 'lp-reports' }, el('h3', { textContent: 'Reports' }),
      el('ul', {}, ...s.reports.slice(0, 3).map(row)),
      more.length > 0 && el('details', {}, el('summary', { textContent: `${plural(more.length, 'older report')}` }), el('ul', {}, ...more.map(row))))));
  cards.set(s.code, box);
  return box;
}
$('cards').append(...sites.map(card));

$('search').hidden = sites.length < 7;
$('search').oninput = (e) => {
  const q = e.target.value.trim().toLowerCase();
  let n = 0;
  for (const s of sites) { const hit = `${s.name} ${s.place}`.toLowerCase().includes(q); cards.get(s.code).hidden = !hit; if (hit) n++; }
  $('empty').textContent = n ? '' : 'No site matches that.';
};

// ---------- where they are: only sites with a map have a known position
const placed = sites.filter((s) => s.center);
if (placed.length) {
  $('map').hidden = false;
  const source = new VectorSource({ features: placed.map((s) => { const f = new Feature(new Point(fromLonLat(s.center))); f.set('site', s); return f; }) });
  const layer = new VectorLayer({
    source,
    style: (f) => new Style({
      image: new Icon({ src: pinSvg('#c4120e'), anchor: [0.5, 39 / 40] }),
      text: new Text({ text: f.get('site').name, font: 'bold 13px system-ui, sans-serif', overflow: true, offsetY: 15, fill: new Fill({ color: '#ffffff' }), backgroundFill: new Fill({ color: 'rgba(20,23,28,.88)' }), padding: [4, 7, 3, 7] }),
    }),
  });
  // With a tabindex on #map, OpenLayers leaves scrolling to the page until the map is clicked.
  const map = new OlMap({ target: 'map', layers: [new TileLayer({ source: new OSM() }), layer], view: new View({ center: [0, 0], zoom: 2, maxZoom: 19 }) });
  map.getView().fit(source.getExtent(), { padding: [60, 90, 45, 90], maxZoom: 13 });
  const at = (e) => map.forEachFeatureAtPixel(e.pixel, (f) => f.get('site'), { hitTolerance: 4 });
  map.on('pointermove', (e) => { map.getTargetElement().style.cursor = at(e) ? 'pointer' : ''; });
  map.on('click', (e) => {
    const s = at(e);
    for (const [code, box] of cards) box.classList.toggle('on', code === s?.code);
    if (s) cards.get(s.code).scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
