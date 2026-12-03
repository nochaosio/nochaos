// Service map data: waits for the caller -> callee edge in the call graph.
import { until } from '../../lib/data.mjs';

export async function waitEdge(c, source, target, { calls, errors, range = '15m', timeout = 300000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/servicegraph?range=${range}`);
    const e = (r.json?.edges || []).find((x) => x.source === source && x.target === target);
    return { done: !!e && (calls == null || e.calls >= calls) && (errors == null || e.errors >= errors), e, r, source: r.json?.source };
  }, { timeout, every: 5000 });
}

/** Labels of the nodes drawn in the map SVG. The name line truncates long names and carries the full
 *  name in a <title> tooltip, so its textContent is "<shown><full>": the tooltip is read when present. */
export const nodeLabels = (t) => t.page.$$eval('#main svg[aria-label="Service map"] g[data-hit] text:first-of-type', (xs) => xs.map((x) => (x.querySelector('title') || x).textContent.trim())).catch(() => []);
/** Node `svc` is on the map (compares with the portal's truncated label). */
export const hasNode = (labels, svc) => labels.some((l) => l === svc || (l.endsWith('…') && svc.startsWith(l.slice(0, -1))));
/** Clicks node `svc` in the SVG. */
export const clickNode = (t, svc) => t.page.evaluate((s) => {
  const g = [...document.querySelectorAll('#main svg[aria-label="Service map"] g[data-hit]')].find((x) => { const tx = x.querySelector('text'); const l = ((tx && tx.querySelector('title')) || tx)?.textContent.trim() || ''; return l === s || (l.endsWith('…') && s.startsWith(l.slice(0, -1))); });
  if (!g) return false;
  g.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true;
}, svc);
/** Row of the source -> target dependencies table (cells as text). */
export const edgeRow = (t, a, b) => t.page.evaluate((x, y) => {
  const tr = [...document.querySelectorAll('#main table tbody tr')].find((r) => { const td = r.querySelectorAll('td'); return td[0]?.innerText.trim() === x && td[1]?.innerText.trim() === y; });
  return tr ? [...tr.querySelectorAll('td')].map((c) => c.innerText.trim()) : null;
}, a, b);

/** Clicks a Segmented button whose group contains the label (the groups have no name). */
export const clickSeg = (t, label) => t.page.evaluate((l) => {
  const b = [...document.querySelectorAll('#main .segmented button')].find((x) => x.innerText.trim() === l);
  if (!b || b.disabled) return false; b.click(); return true;
}, label);
