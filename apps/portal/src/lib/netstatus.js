// Internet status (top bar globe): labels, worst status, history bars. Pure.

export const STATUS_LABEL = {
  operational: 'Operational', degraded: 'Degraded', partial_outage: 'Partial outage', major_outage: 'Major outage', unknown: 'Unknown',
};
const RANK = { operational: 0, unknown: 1, degraded: 2, partial_outage: 3, major_outage: 4 };
export const CATEGORY_ORDER = ['Cloud', 'CDN and hosting', 'Developer tools', 'AI', 'Communication', 'Productivity', 'Commerce and social'];

/** The worst status of a list (unknown only when nothing is known). */
export function worstOf(list = []) {
  let w = null;
  for (const p of list) {
    if (p.status === 'unknown') continue;
    if (w === null || RANK[p.status] > RANK[w]) w = p.status;
  }
  return w || (list.length ? 'unknown' : 'operational');
}

/** Operational and with-problems counts (unknown is neither). */
export function statusCounts(list = []) {
  const operational = list.filter((p) => p.status === 'operational').length;
  const problems = list.filter((p) => p.status !== 'operational' && p.status !== 'unknown').length;
  return { operational, problems };
}

/** n bars over the last 24 h, each the worst status checked in it (null when not checked). */
export function historyBars(history = [], n = 48, now = Date.now()) {
  const span = 24 * 3600e3;
  const from = now - span;
  const step = span / n;
  const bars = Array.from({ length: n }, (_, i) => ({ from: from + i * step, status: null }));
  for (const h of history || []) {
    const t = Date.parse(h.at);
    if (!(t >= from) || t > now) continue;
    const i = Math.min(n - 1, Math.floor((t - from) / step));
    const cur = bars[i].status;
    if (cur === null || RANK[h.status] > RANK[cur]) bars[i].status = h.status;
  }
  return bars;
}
