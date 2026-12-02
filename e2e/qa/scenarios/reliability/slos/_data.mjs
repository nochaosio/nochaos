// SLOs scenario helpers: traffic of 200 requests with known errors and slow
// ones, wait for the preview to count everything, creation with cleanup.
import { requests, traffic, until } from '../../lib/data.mjs';
export { acceptDialogs } from '../../overview/_data.mjs';

/** n `GET /api/cart` requests: the first `errors` with 500, the last `slow` with 400 ms (the rest 20 ms). */
export async function sloTraffic(f, c, key, caller, callee, { n = 200, errors = 10, slow = 0 } = {}) {
  return traffic(f, c, key, { caller, callee, requests: requests(n, { op: '/api/cart', errors, durMs: (i) => (i >= n - slow ? 400 : 20), startAgoMs: 170000, spreadMs: Math.floor(60000 / n) }) });
}
export const sloBody = (name, service, extra = {}) => ({ name, description: 'qa/scenarios', environment: 'qa-scn', service, operation: '*', sli: 'availability', objective: 0.99, window_days: 7, ...extra });

/** Waits until the SLO preview counts `total` requests (Flink closes the minute). */
export async function waitPreview(f, c, body, total) {
  const p = await until(async () => { const r = await c.post('/api/slos/preview', body); return { done: r.json?.status?.total >= total, r }; }, { timeout: 300000, every: 5000 });
  f.check(`SLO preview counts ${total} requests`, p.r?.json?.status?.total === total, `${p.r?.json?.status?.total} (HTTP ${p.r?.status})`);
  return p.r?.json?.status || {};
}
export async function createSlo(f, c, body, label = 'create the SLO via the API') {
  const r = await c.post('/api/slos', body);
  f.check(label, [200, 201].includes(r.status) && r.json?.id, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (r.json?.id) f.onCleanup(() => c.del(`/api/slos/${r.json.id}`));
  return r.json?.id;
}
export const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
