// Metrics > Dashboards: dashboards provisioned in the tenant Grafana, with the RED of the traffic sent.
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { send, requests } from '../../apm/_send.mjs';

const svc = `qa-dash-${CFG.runId}`;
const SPEC = {
  title: 'Metrics > Dashboards',
  objetivo: 'Verify that the provisioned dashboards load and that the RED dashboard shows the calls of the service sent.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send 30 requests (3 with errors) to `qa-dash-<RUN>`', 'List `GET /grafana/api/search?type=dash-db` and open each dashboard through the API', 'Query `oop_red_calls_total` for the service (sum over 15 min)', 'Open `/dashboards` and `/dashboards?d=oop-red&service=<svc>`'],
  entrada: '- `qa-dash-<RUN>-web` -> `qa-dash-<RUN>`, 30 x `GET /api/orders`, 3 with errors',
  esperado: ['At least 1 dashboard, each with panels', 'RED: 30 calls', 'RED dashboard screen shows the panel titles'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: `${svc}-web`, callee: svc, requests: requests(30, { errors: 3 }) });
  const s = await c.get('/grafana/api/search?type=dash-db');
  const dashes = s.json || [];
  f.check('dashboards provisioned', s.status === 200 && dashes.length > 0, dashes.map((d) => d.uid).join(', '));
  const titles = {};
  for (const d of dashes) {
    const dd = await c.get(`/grafana/api/dashboards/uid/${d.uid}`);
    titles[d.uid] = (dd.json?.dashboard?.panels || []).map((x) => x.title).filter(Boolean);
    f.check(`dashboard ${d.uid} loads with panels`, dd.status === 200 && titles[d.uid].length > 0, `${titles[d.uid].length} panels`);
  }
  const q = `sum(sum_over_time(oop_red_calls_total{service_name="${svc}",span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"}[15m]))`;
  const red = await until(async () => { const r = await c.promql(q); const v = Number(r[0]?.value?.[1]); return { done: Math.abs(v - 30) < 0.01, v }; }, { timeout: 240000, every: 5000 });
  f.check('RED: 30 calls in the dashboard', red.done, red.v);
  await f.screen('/dashboards', { label: 'Dashboards (list)', frames: true, expect: [/RED/i],
    crops: [{ name: 'dashboards-list', selector: '#main iframe', maxHeight: 600, caption: 'List of provisioned dashboards' }] });
  await f.screen(`/dashboards?d=oop-red&service=${encodeURIComponent(svc)}&range=15m`, { label: 'Service RED dashboard', frames: true, dataTimeout: 45000, expect: (titles['oop-red'] || []).slice(0, 2),
    crops: [{ name: 'dashboard-red', selector: '#main iframe', maxHeight: 800, caption: `RED dashboard filtered by ${svc}` }] });
});
