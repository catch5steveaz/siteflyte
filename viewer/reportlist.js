// Report files as rows with Open and Download, on the company page and a site's own reports page.
const TYPES = { pdf: 'PDF', xlsx: 'Excel', xls: 'Excel', docx: 'Word', csv: 'CSV' };
export const typeOf = (fileName) => { const e = /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1].toLowerCase() ?? ''; return TYPES[e] ?? e.toUpperCase(); };
export const sizeOf = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
/** "2026-10-13" as "October 13, 2026". */
export const dayOf = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
export const reportUrl = (base, r) => `${base}/reports/${r.id}/${encodeURIComponent(r.fileName)}`;

export function reportRow(base, r) {
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const type = typeOf(r.fileName), url = reportUrl(base, r);
  // Only a PDF opens in the browser; the others are saved either way.
  return el('li', { className: 'lp-report' },
    el('div', {}, el('a', { className: 'title', href: url, target: '_blank', rel: 'noopener', textContent: r.title }),
      el('span', { textContent: `${dayOf(r.date)} · ${type} · ${sizeOf(r.size)}` })),
    el('a', { className: 'lp-btn', href: `${url}?download=1`, textContent: 'Download', ariaLabel: `Download ${r.title}` }));
}
