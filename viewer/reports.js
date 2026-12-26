// One site's report files, newest first (src/server/reports.ts).
import { DATA_BASE, loadSite, decorateHeader } from './site.js';
import { reportRow } from './reportlist.js';

const $ = (id) => document.getElementById(id);
$('to-site').href = `./map.html${location.search}`;
try {
  const site = await loadSite();
  $('name').textContent = `${site.name ?? site.site}: reports`;
  document.title = `Reports · ${site.name ?? site.site} · Top Flight Aerial`;
  decorateHeader(site);
  const res = await fetch(`${DATA_BASE}/reports`, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  const { reports } = await res.json();
  if (!reports.length) $('summary').textContent = 'No reports yet.';
  else {
    const ul = document.createElement('ul');
    ul.append(...reports.map((r) => reportRow(DATA_BASE, r)));
    $('list').append(ul);
  }
} catch {
  $('name').textContent = 'Reports';
  $('summary').textContent = 'The reports could not be loaded. This link may not show reports, or it may have been turned off.';
}
