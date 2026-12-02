// APM > Deployments data: old version with good traffic and new version with errors, and the wait
// for the deployment (and for the verdict, taken 5 min after the first span of the new version).
import { requests, traffic, until } from '../../lib/data.mjs';

/** v1 (`n1` ok req, 20 ms) from 9 to 7 min ago; v2 (`n2` req, `err2` with an error) from 6 min ago until now. */
export async function deploy(f, c, key, web, api, { v1 = '1.0.0', v2 = '2.0.0', n1 = 120, n2 = 80, err2 = 40, dur2 = 20 } = {}) {
  await traffic(f, c, key, { caller: web, callee: api, version: v1, requests: requests(n1, { op: '/api/items', durMs: 20, startAgoMs: 420000, spreadMs: 1000 }) }, `traffic ${v1}`);
  // Errors interleaved with successes over the 6 min of the new version.
  const reqs = Array.from({ length: n2 }, (_, i) => ({ op: '/api/items', error: i % Math.round(n2 / Math.max(1, err2)) === 0 && i / Math.round(n2 / Math.max(1, err2)) < err2, errorType: 'UpstreamError', errorMessage: 'bad gateway', durMs: dur2, agoMs: 5000 + i * Math.floor(355000 / n2) }));
  await traffic(f, c, key, { caller: web, callee: api, version: v2, requests: reqs }, `traffic ${v2}`);
  return reqs.filter((r) => r.error).length;
}

export async function waitDeploy(c, api, version, { verdict = false, timeout = 480000 } = {}) {
  return until(async () => {
    const r = await c.get('/api/deployments?range=1h');
    const d = (r.json?.deployments || r.json || []).find?.((x) => x.service === api && x.version === version);
    return { done: !!d && (!verdict || (d.verdict && d.verdict !== 'pending')), d };
  }, { timeout, every: 10000 });
}
