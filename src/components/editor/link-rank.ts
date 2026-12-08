// Ranking for the [[ link picker: items whose title, type or holder match what was typed come
// first; the rest of the search results show only when nothing matches by name.

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well `query` names an item with these fields (the first field is the title):
 * 0 is no match. Every query word must start some word of a field (prefix matching,
 * so "pass" finds "Passport"); a title that starts with the query ranks highest.
 */
export function matchScore(query: string, fields: (string | null | undefined)[]): number {
  const q = words(query);
  if (!q.length) return 0;
  const fw = fields.map((f) => words(f ?? ''));
  let score = 0;
  for (const w of q) {
    let best = 0;
    fw.forEach((ws, i) => {
      for (const x of ws) {
        const s = x === w ? 3 : x.startsWith(w) ? 2 : 0;
        // Title words count more than type or holder words.
        if (s) best = Math.max(best, i === 0 ? s + 1 : s);
      }
    });
    if (!best) return 0;
    score += best;
  }
  const title = (fields[0] ?? '').toLowerCase().trim();
  if (title.startsWith(query.toLowerCase().trim())) score += 2;
  return score;
}

/**
 * Keep the items that match by name, best first (search order breaks ties). When no item in
 * any of the groups matches, every group is returned unchanged, so the picker never goes empty
 * while the search found something.
 */
export function rankGroups<T>(query: string, groups: { items: T[]; fields(x: T): (string | null | undefined)[] }[]): T[][] {
  if (!words(query).length) return groups.map((g) => g.items);
  const ranked = groups.map((g) =>
    g.items
      .map((x, i) => ({ x, i, s: matchScore(query, g.fields(x)) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((r) => r.x),
  );
  return ranked.some((r) => r.length) ? ranked : groups.map((g) => g.items);
}
