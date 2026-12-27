// The Materials panel (staff): the list stockpiles are labeled from, and how they look on the map.
// Every change is saved at once, for all of the company's sites.
import { DEFAULT_LIST, byYard, money } from './stockpiles.js';
import { fmt } from './measure.js';

const COLORS = ['#66ff33', '#66ffff', '#2f6bff', '#ff3b30', '#ff8c1a', '#a970ff', '#ff4fd8', '#c49a6c', '#9aa3ae', '#ffffff'];
const WRENCH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.8-.7-.7-2.8z"/></svg>';
const BIN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';

/**
 * @param list    the list as the portal gave it (with `rev` and `company`)
 * @param used    (id) → how many stockpiles on this site have that material
 * @param save    async (list) → the saved list; throws with a message for the person
 * @param changed (list) → after each save
 */
export function showMaterials({ list, used, save, changed }) {
  document.querySelector('.mat-dialog')?.remove();
  const d = document.createElement('dialog');
  d.className = 'ctl-dialog mat-dialog';
  d.setAttribute('aria-labelledby', 'mat-title');
  d.innerHTML = `
    <div class="mat-head"><h2 id="mat-title">Materials</h2><button type="button" class="d-close" aria-label="Close materials">×</button></div>
    <p class="hint mat-for"></p>
    <div class="mat-set">
      <label>Undefined material color <input type="color" class="mat-undef" /></label>
      <label>Currency symbol <input class="mat-cur" maxlength="6" size="5" autocomplete="off" /></label>
      <label><input type="checkbox" class="mat-fill" /> Show fill</label>
    </div>
    <p class="hint">Show fill off: stockpiles are outlined, and fill when the mouse is over them.</p>
    <div class="mat-bar"><input type="search" class="mat-search" placeholder="Search" aria-label="Search materials" /><button type="button" class="plan-btn primary mat-add">Add material</button></div>
    <form class="mat-form" hidden>
      <label>Name <input name="name" maxlength="40" required autocomplete="off" /></label>
      <label>Color <input name="color" type="color" /></label>
      <label class="mat-opt"><input type="checkbox" name="hasDensity" /> Density <span><input name="density" type="number" min="0.01" max="20" step="any" inputmode="decimal" aria-label="Density, tons per cubic yard" /> tons/yd³</span></label>
      <label class="mat-opt"><input type="checkbox" name="hasValue" /> Price <span><input name="value" type="number" min="0.01" max="1000000" step="any" inputmode="decimal" aria-label="Price" /> <i class="mat-per"></i> per <select name="per" aria-label="Price per"><option value="yd">yd³</option><option value="ton">ton</option></select></span></label>
      <div class="mat-act"><button type="submit" class="plan-btn primary">Save material</button><button type="button" class="plan-btn mat-cancel">Cancel</button></div>
    </form>
    <p class="mat-msg" role="status"></p>
    <ul class="mat-list"></ul>`;
  document.body.append(d);
  const q = (s) => d.querySelector(s), form = q('.mat-form'), field = (n) => form.elements[n];
  let now = { ...DEFAULT_LIST, ...list }, editing = null, busy = false;
  const say = (t) => { q('.mat-msg').textContent = t; };
  q('.mat-for').textContent = now.company ? `For ${now.company}: used on all of its sites, and on no other company's.` : 'For this site only: it is not in a company. Put it in one on the Manage page to share a list between its sites.';

  // One save at a time, each from what the portal last returned.
  async function store(patch) {
    if (busy) return false;
    busy = true;
    say('Saving…');
    try {
      now = { ...now, ...(await save({ ...now, ...patch })) };
      changed(now);
      say('Saved.');
      return true;
    } catch (e) { say(`Not saved: ${e.message}`); return false; } finally { busy = false; render(); }
  }

  function render() {
    q('.mat-undef').value = now.undefinedColor;
    q('.mat-cur').value = now.currency;
    q('.mat-fill').checked = now.showFill;
    const find = q('.mat-search').value.trim().toLowerCase();
    const items = now.items.filter((m) => m.name.toLowerCase().includes(find)).sort((a, b) => a.name.localeCompare(b.name));
    q('.mat-search').hidden = !now.items.length;
    q('.mat-list').replaceChildren(...items.map((m) => {
      const li = document.createElement('li');
      li.innerHTML = `<i></i><div><strong></strong><small></small></div><button type="button">${WRENCH}</button><button type="button">${BIN}</button>`;
      li.querySelector('i').style.background = m.color;
      li.querySelector('strong').textContent = m.name;
      li.querySelector('small').textContent = [m.density && `${fmt(m.density)} tons/yd³`, m.value && `${money(now.currency, m.value, 2)} per ${byYard(m) ? 'yd³' : 'ton'}`].filter(Boolean).join(' · ') || 'No density or price';
      const [edit, del] = li.querySelectorAll('button');
      edit.title = `Change ${m.name}`; edit.setAttribute('aria-label', edit.title);
      del.title = `Delete ${m.name}`; del.setAttribute('aria-label', del.title);
      edit.onclick = () => open(m);
      del.onclick = () => {
        const n = used(m.id);
        if (!confirm(`Delete ${m.name}?${n ? ` ${n} stockpile${n === 1 ? '' : 's'} on this site will show as undefined.` : ''}${now.company ? ` It goes from all of ${now.company}'s sites.` : ''}`)) return;
        if (editing?.id === m.id) shut();
        store({ items: now.items.filter((x) => x.id !== m.id) });
      };
      return li;
    }));
    if (!items.length) { const li = document.createElement('li'); li.className = 'hint'; li.textContent = now.items.length ? 'No material by that name.' : 'No materials yet. Add gravel, sand or whatever is on the ground, then pick it on each stockpile.'; q('.mat-list').append(li); }
  }

  const syncForm = () => {
    field('density').disabled = !field('hasDensity').checked;
    // Tons come from the density, so without one a price can only be per yd³.
    field('per').options[1].disabled = !field('hasDensity').checked;
    field('value').disabled = field('per').disabled = !field('hasValue').checked;
    field('density').required = field('hasDensity').checked;
    field('value').required = field('hasValue').checked;
  };
  function open(m) {
    editing = m ?? { id: crypto.randomUUID() };
    form.hidden = false;
    field('name').value = m?.name ?? '';
    field('color').value = m?.color ?? COLORS.find((c) => !now.items.some((i) => i.color === c)) ?? COLORS[0];
    field('hasDensity').checked = !!m?.density;
    field('density').value = m?.density ?? '';
    field('hasValue').checked = !!m?.value;
    field('value').value = m?.value ?? '';
    field('per').value = m?.density && !byYard(m) ? 'ton' : 'yd';
    q('.mat-per').textContent = now.currency;
    say('');
    syncForm();
    field('name').focus();
  }
  function shut() { editing = null; form.hidden = true; }
  field('hasDensity').onchange = () => {
    const on = field('hasDensity').checked;
    if (on && !field('value').value && !now.items.some(byYard)) field('per').value = 'ton';
    if (!on && field('per').value === 'ton') {
      // A price per ton is a different number per yd³: ask for it rather than keep it.
      field('per').value = 'yd';
      if (field('value').value) { field('value').value = ''; say('Without a density the price is per yd³. Type that price.'); }
    }
    syncForm();
    if (on) field('density').focus(); else if (field('hasValue').checked) field('value').focus();
  };
  field('hasValue').onchange = () => { syncForm(); if (field('hasValue').checked) field('value').focus(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = field('name').value.trim();
    if (!name) { say('Type a name first.'); return; }
    if (now.items.some((i) => i.id !== editing.id && i.name.toLowerCase() === name.toLowerCase())) { say(`There is already a material called ${name}.`); return; }
    const m = {
      id: editing.id, name, color: field('color').value,
      density: field('hasDensity').checked ? Number(field('density').value) : null,
      value: field('hasValue').checked ? Number(field('value').value) : null,
      per: field('per').value,
    };
    const items = now.items.some((i) => i.id === m.id) ? now.items.map((i) => (i.id === m.id ? m : i)) : [...now.items, m];
    if (await store({ items })) shut();
  };
  q('.mat-cancel').onclick = shut;
  q('.mat-add').onclick = () => open(null);
  q('.mat-search').oninput = render;
  q('.mat-undef').onchange = (e) => store({ undefinedColor: e.target.value });
  q('.mat-fill').onchange = (e) => store({ showFill: e.target.checked });
  q('.mat-cur').onchange = (e) => { const c = e.target.value.trim(); if (c) store({ currency: c }); else render(); };
  q('.d-close').onclick = () => d.close();
  d.addEventListener('close', () => d.remove());
  render();
  d.showModal();
}
