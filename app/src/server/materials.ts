// The materials stockpiles are labeled with (name, color, tons per yd³, value per ton or per yd³), and how they
// look on the map. Each company has its own list, used on all of its sites; a site in no company has
// a list of its own. A markup keeps only the material's id (markups.material), so one from another
// company's list names nothing here and the stockpile shows as undefined.
//
// Read with the markups (GET <base>/markups, src/server/markups.ts); staff save the whole list:
//   PUT /data/<code>/markups/materials   { rev, currency, undefinedColor, showFill, items }
// Share links get the dollar values only where the site's switch allows it.

export type Material = {
  id: string;
  name: string;
  color: string;
  /** Tons per yd³, or null when it isn't weighed. */
  density: number | null;
  /** In the list's currency, per ton or per yd³ (`per`), or null. */
  value: number | null;
  /** What `value` is for one of. Lists saved before there was a choice don't have it: per ton. */
  per?: "ton" | "yd";
};
export type MaterialList = {
  currency: string;
  undefinedColor: string;
  showFill: boolean;
  items: Material[];
};

export const EMPTY_LIST: MaterialList = { currency: "$", undefinedColor: "#ffcc00", showFill: true, items: [] };
export const MATERIAL_ID = /^[0-9a-f-]{36}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_ITEMS = 100;

/** Whose list it is: a site's own, or its company's. */
export const siteKey = (code: string) => `s:${code.toUpperCase()}`;
export const companyKey = (id: string) => `c:${id}`;

/** A list as sent by the panel, checked; null when anything in it is wrong. */
export function parseMaterials(body: unknown): MaterialList | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const currency = typeof b.currency === "string" ? b.currency.trim() : "";
  if (!currency || currency.length > 6) return null;
  if (typeof b.undefinedColor !== "string" || !COLOR.test(b.undefinedColor)) return null;
  if (typeof b.showFill !== "boolean" || !Array.isArray(b.items) || b.items.length > MAX_ITEMS) return null;
  // null: not set. A density or value of 0 says nothing, so it isn't kept.
  const amount = (v: unknown, max: number) =>
    v === null || v === undefined ? null : typeof v === "number" && v > 0 && v <= max ? v : undefined;
  const items: Material[] = [];
  const ids = new Set<string>(), names = new Set<string>();
  for (const it of b.items as (Record<string, unknown> | null)[]) {
    if (!it || typeof it !== "object") return null;
    const name = typeof it.name === "string" ? it.name.trim() : "";
    const density = amount(it.density, 20), value = amount(it.value, 1_000_000);
    if (typeof it.id !== "string" || !MATERIAL_ID.test(it.id) || ids.has(it.id)) return null;
    if (!name || name.length > 40 || names.has(name.toLowerCase())) return null;
    if (typeof it.color !== "string" || !COLOR.test(it.color)) return null;
    if (density === undefined || value === undefined) return null;
    if (it.per !== undefined && it.per !== "ton" && it.per !== "yd") return null;
    ids.add(it.id);
    names.add(name.toLowerCase());
    items.push({ id: it.id, name, color: it.color.toLowerCase(), density, value, per: it.per ?? "ton" });
  }
  return { currency, undefinedColor: b.undefinedColor.toLowerCase(), showFill: b.showFill, items };
}

async function scopeOf(db: D1Database, code: string) {
  const row = await db
    .prepare(
      `SELECT s.company_id AS id, c.name AS name, s.client_stock_values AS show_values
       FROM sites s LEFT JOIN companies c ON c.id = s.company_id WHERE s.code = ?`,
    )
    .bind(code.toUpperCase())
    .first<{ id: string | null; name: string | null; show_values: number }>();
  return { owner: row?.id ? companyKey(row.id) : siteKey(code), company: row?.name ?? null, values: !!row?.show_values };
}

/** The list this site uses, as this caller may see it. */
export async function materialsFor(db: D1Database, code: string, manage: boolean) {
  const { owner, company, values } = await scopeOf(db, code);
  const row = await db
    .prepare(`SELECT data, rev FROM material_lists WHERE owner = ?`)
    .bind(owner)
    .first<{ data: string; rev: number }>();
  const list = row ? (JSON.parse(row.data) as MaterialList) : EMPTY_LIST;
  if (manage) return { ...list, rev: row?.rev ?? 0, company };
  return { ...list, items: values ? list.items : list.items.map((m) => ({ ...m, value: null })) };
}

/**
 * Saves the list of this site's company (or of the site). False when someone else saved it since
 * `rev` was read, so their change isn't lost.
 */
export async function saveMaterials(db: D1Database, code: string, list: MaterialList, rev: number, by: string) {
  const { owner } = await scopeOf(db, code);
  const saved = await db
    .prepare(
      `INSERT INTO material_lists (owner, data, rev, updated_by) SELECT ?1, ?2, 1, ?4 WHERE ?3 = 0
         OR EXISTS (SELECT 1 FROM material_lists WHERE owner = ?1)
       ON CONFLICT (owner) DO UPDATE SET data = ?2, rev = rev + 1, updated_by = ?4, updated_at = current_timestamp
         WHERE rev = ?3 RETURNING rev`,
    )
    .bind(owner, JSON.stringify(list), rev, by)
    .first<{ rev: number }>();
  return saved !== null;
}

/** A site put into a company that has no list yet brings its own along, with its stockpiles' labels. */
export async function takeListAlong(db: D1Database, code: string, companyId: string) {
  await db
    .prepare(
      `INSERT INTO material_lists (owner, data, rev, updated_by)
       SELECT ?2, data, 1, updated_by FROM material_lists WHERE owner = ?1
       ON CONFLICT (owner) DO NOTHING`,
    )
    .bind(siteKey(code), companyKey(companyId))
    .run();
}
