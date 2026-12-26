// The projects page: finding, filtering and ordering (no DOM, tested in projects.test.ts).

type Listed = { name: string; client: string | null; place: string; latest: string | null };
export type Order = "latest" | "name";

/** Everything with every word typed in its name, company or place, in the order asked for. */
export function listProjects<T extends Listed>(
  all: T[],
  { query, company, order }: { query: string; company: string | null; order: Order },
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const byName = (a: T, b: T) =>
    a.name.localeCompare(b.name, "en-US", { numeric: true, sensitivity: "base" });
  return all
    .filter((p) => company === null || (p.client ?? "") === company)
    .filter((p) => {
      const text = `${p.name} ${p.client ?? ""} ${p.place}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) =>
      // Newest flight first; ones with no flight yet come last.
      order === "name" || a.latest === b.latest
        ? byName(a, b)
        : a.latest === null
          ? 1
          : b.latest === null
            ? -1
            : b.latest.localeCompare(a.latest),
    );
}

/** What the eye on a card means, in full. */
export function viewsText(views: number, last: string | null): string {
  if (!views || !last) return "Not opened from a share link yet";
  return `Opened ${views.toLocaleString("en-US")} ${views === 1 ? "time" : "times"} from share links, last on ${shortDay(last)}`;
}

/** "2026-12-03" as "Dec 3, 2026", the same on the server and in every time zone. */
export function shortDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
