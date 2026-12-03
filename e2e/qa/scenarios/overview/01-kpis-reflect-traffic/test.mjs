// Overview, scenario 01: the KPIs (Throughput, Error rate, Active services) match the API
// for the same environment and include the sent traffic.
import { scenario, sleep } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../lib/data.mjs';
import { ENV, envPicker, kpis, rate, pct, count } from '../_data.mjs';

const web = name('vitrine'); const api = name('checkout');
await scenario(import.meta.url, {
  title: 'Overview: KPIs reflect the sent traffic',
  objetivo: 'Whoever opens the Overview filtered by an environment sees in the Throughput, Error rate and Active services cards the same numbers the API computes, already counting the traffic just sent (like the "Service summary" in Datadog/New Relic).',
  pre: ['Account signed in as admin', 'Key in the scenario environment `QA_ENV` (default `qa-scn`; the key stamps the environment)'],
  passos: ['Send 60 requests `vitrine -> checkout`, 6 with an error', 'Wait for checkout in RED with 60 calls', 'Open `/?env=<QA_ENV>&range=15m`', 'Read the Throughput, Error rate and Active services cards', 'Query `/api/red/overview?range=15m&env=<QA_ENV>` at the same moment and compare (up to 3 attempts, other scenarios send data to the same environment)'],
  entrada: '- `qa-s-<RUN>-checkout`: 60 x `GET /api/checkout`, 30 ms, 6 with HTTP 500 (10 %), 2 to 1 min ago\n- Environment `QA_ENV` (shared with other scenarios: compared with the API, not with an absolute value)',
  esperado: ['Checkout RED: 60 calls, 10 % errors', 'Throughput, Error rate and Active services on screen equal to the formatted API values', 'Environment checklist in the top bar shows the environment', 'API counts >= 1 active service and rps > 0'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(60, { op: '/api/checkout', errors: 6, durMs: 30, startAgoMs: 120000, spreadMs: 1000 }) });
  const w = await waitService(c, api, { calls: 60 });
  f.check('checkout RED: 60 calls and 10 % errors', w.done && Math.abs(w.s.error_rate - 0.1) < 0.005, `${w.n} calls, error ${w.s?.error_rate}`);
  const t = await f.desk(`/?env=${ENV}&range=15m`);
  await t.see(['Throughput', 'Error rate', 'Active services']);
  const pk = await envPicker(t.page);
  f.ui(`top bar environment picker shows ${ENV}`, pk === `Environments: ${ENV}`, pk);
  let ui; let want; let ok = false;
  for (let i = 0; i < 3 && !ok; i++) {
    if (i) { await t.click('Refresh', { within: '#main' }); await sleep(3000); }
    ui = await kpis(t.page);
    const ov = (await c.get(`/api/red/overview?range=15m&env=${ENV}`)).json?.current || {};
    want = { Throughput: rate(ov.rps), 'Error rate': pct(ov.error_rate), 'Active services': count(ov.services || 0) };
    ok = Object.entries(want).every(([k, v]) => (ui[k] || '') === v);
    f.info(`attempt ${i + 1}`, `screen ${JSON.stringify(ui)} | API ${JSON.stringify(want)} (rps ${ov.rps}, services ${ov.services})`);
    if (i === 0) f.check('API: environment overview with rps > 0 and >= 1 service', ov.rps > 0 && ov.services >= 1, `rps ${ov.rps}, ${ov.services} services`);
  }
  for (const k of Object.keys(want)) f.ui(`card ${k} equals the API`, (ui[k] || '') === want[k], `screen ${ui[k]} / API ${want[k]}`);
  await t.shot('kpis', { selector: '#main .grid.g5' }, `Overview KPIs in the ${ENV} environment`);
  t.clean();
});
