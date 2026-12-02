// Ranking for the command palette: case-insensitive, prefers prefix and word
// matches over loose subsequence matches, so "svc map" finds "Service map"
// and "chk" finds "checkout".

/** Score of `text` for `query` (higher is better), or -1 when it does not match. */
export function score(text, query) {
  const t = String(text || '').toLowerCase();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - Math.min(t.length, 200);
  const idx = t.indexOf(q);
  if (idx >= 0) {
    const wordStart = idx === 0 || /[\s/_.:-]/.test(t[idx - 1]);
    return (wordStart ? 600 : 400) - idx;
  }
  // Every query word must appear as the start of some word, in any order.
  const words = q.split(/\s+/);
  const tokens = t.split(/[\s/_.:-]+/);
  if (words.length > 1 && words.every((w) => tokens.some((k) => k.startsWith(w)))) return 300;
  // Loose subsequence: characters in order, penalised by the gaps between them.
  let pos = -1;
  let gaps = 0;
  for (const ch of q.replace(/\s+/g, '')) {
    const next = t.indexOf(ch, pos + 1);
    if (next < 0) return -1;
    if (pos >= 0) gaps += next - pos - 1;
    pos = next;
  }
  return Math.max(1, 200 - gaps * 5);
}

/**
 * Items matching the query, best first. Each item is scored on `label` and,
 * at a lower weight, on `keywords`; ties keep the input order.
 */
export function rank(items, query, limit = 50) {
  const q = String(query || '').trim();
  if (!q) return items.slice(0, limit);
  return items
    .map((item, i) => {
      const main = score(item.label, q);
      const extra = item.keywords ? score(item.keywords, q) : -1;
      const best = Math.max(main, extra >= 0 ? extra - 100 : -1);
      return { item, i, s: best };
    })
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}
