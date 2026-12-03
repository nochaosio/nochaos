// APM > Deployments: detecting a new service.version and comparing it with the previous one.
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { send, requests } from '../_send.mjs';

const R = CFG.runId;
const web = `qa-dep-${R}-web`; const api = `qa-dep-${R}-api`;
const SPEC = {
  title: 'APM > Deployments',
  objetivo: 'Verify that a new `service.version` is detected as a deployment, with the right previous version and the rollout/regressions detail.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment', 'Flink deployments job running (the tracker only counts a deployment after 100 spans of the service)'],
  passos: ['Send 120 requests from api on `service.version=1.0.0` (5 to 3 min ago)', 'Send 30 requests on `2.0.0` (now), with higher latency (regression)', 'Poll `GET /api/deployments?range=1h` until api 2.0.0 shows up (up to 5 min)', 'Fetch the detail', 'Open `/deployments` and `/deployments/<id>`; empty state'],
  entrada: '- `qa-dep-<RUN>-api` v1.0.0: 120 x `GET /api/items` 20 ms\n- v2.0.0: 30 x `GET /api/items` 300 ms',
  esperado: ['Deployment api 2.0.0 with previous_version 1.0.0', 'Detail HTTP 200 with the service', 'Screen shows 2.0.0 and the detail opens'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  // The module is off by default in the community edition (catalog maturity).
  if (c.me.modules?.deployments === false) {
    f.info('modules.deployments', 'false');
    f.block('module deployments off for the account (modules.deployments=false)');
    return;
  }
  const key = await f.key();
  await send(f, c, key, { caller: web, callee: api, version: '1.0.0', requests: requests(120, { op: '/api/items', durMs: 20, startAgoMs: 300000, spreadMs: 1000 }) }, 'v1.0.0');
  await send(f, c, key, { caller: web, callee: api, version: '2.0.0', requests: requests(30, { op: '/api/items', durMs: 300, startAgoMs: 40000, spreadMs: 1000 }) }, 'v2.0.0');
  const dp = await until(async () => {
    const r = await c.get('/api/deployments?range=1h');
    const d = (r.json?.deployments || r.json || []).find?.((x) => x.service === api && x.version === '2.0.0');
    return { done: !!d, d, r };
  }, { timeout: 360000, every: 10000 });
  f.check('deployment api 2.0.0 detected', dp.done, dp.d ? `previous ${dp.d.previous_version}, verdict ${dp.d.verdict}` : JSON.stringify(dp.r?.json || {}).slice(0, 160));
  if (dp.d) {
    const dd = await c.get(`/api/deployments/${dp.d.id}`);
    f.check('deployment detail', dd.status === 200 && dd.json?.service === api, `HTTP ${dd.status}`);
    f.check('previous version 1.0.0', (dd.json?.previous_version || dp.d.previous_version) === '1.0.0', dd.json?.previous_version);
    f.info('deployment verdict', `${dd.json?.verdict || dp.d.verdict} (latency 20 ms -> 300 ms)`);
    await f.screen(`/deployments?range=1h`, { label: 'Deployments', expect: [api, '2.0.0'],
      crops: [{ name: 'deployments-kpis', text: 'With regressions', container: '.kpis, .grid', caption: 'Deployments KPIs' }, { name: 'deployments-row', text: api, container: 'tr', caption: `Row of deployment ${api} 2.0.0` }] });
    await f.screen(`/deployments/${dp.d.id}`, { label: 'Deployment detail', expect: ['2.0.0', 'Compared with'],
      crops: [{ name: 'deployment-summary', text: 'Compared with', container: '.kpis, .grid', caption: 'Verdict and comparison 1.0.0 -> 2.0.0' }, { name: 'deployment-latency', text: 'Latency p95', caption: 'Latency p95 before and after' }] });
  } else {
    await f.screen(`/deployments?range=1h`, { label: 'Deployments', crops: [{ name: 'deployments-list', selector: '#main', caption: 'Deployments list' }] });
  }
  await f.emptyState('/deployments?range=1h&env=qa-vazio', { label: 'Deployments with no data', want: /No deployments in this range/i, crop: { name: 'deployments-empty', text: 'No deployments in this range', caption: 'Empty state' } });
});
