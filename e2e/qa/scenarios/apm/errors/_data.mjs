// APM > Errors data: waits for the error groups of a service with their counts.
import { until } from '../../lib/data.mjs';

export async function waitGroups(c, svc, want, { range = '1h', timeout = 240000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/errors?range=${range}`);
    const gs = (r.json?.groups || r.json || []).filter?.((x) => x.service === svc) || [];
    const by = Object.fromEntries(gs.map((g) => [g.type, g]));
    return { done: Object.entries(want).every(([ty, n]) => by[ty]?.in_range >= n), gs, by };
  }, { timeout, every: 5000 });
}
/** Page KPIs (label -> value). */
export const kpis = (t) => t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#main .kpi')].map((k) => [k.querySelector('.kpi-label')?.textContent.trim(), k.querySelector('.kpi-value')?.textContent.trim()])));
/** Rows of the groups table: { type, message, service, count }. */
export const groupRows = (t) => t.page.$$eval('#main table tbody tr', (xs) => xs.map((tr) => { const td = tr.querySelectorAll('td'); return { type: td[0]?.querySelector('.strong')?.innerText.trim(), message: td[0]?.querySelector('.mono')?.innerText.trim(), service: td[1]?.querySelector('.strong')?.innerText.trim(), count: td[4]?.innerText.trim() }; }));
