// APM > Traces data: waits until the search lists the service traces.
import { until } from '../../lib/data.mjs';

export async function waitTraces(c, svc, n, { range = '15m', errors = false, timeout = 240000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/traces/search?service=${encodeURIComponent(svc)}&range=${range}&limit=100${errors ? '&errors=true' : ''}`);
    const l = Array.isArray(r.json) ? r.json : [];
    return { done: l.length >= n, l, n: l.length };
  }, { timeout, every: 4000 });
}
/** Title of the result card ("N traces") and the hint ("K with errors"). */
export const resultTitle = (t) => t.page.evaluate(() => {
  const h = [...document.querySelectorAll('#main .card-header, #main header')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()).find((x) => /^\d+ traces/.test(x));
  return h || '';
});
