// APM > Services, scenario 03: from the list to the detail in one click; KPIs and endpoints match what was sent.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../../lib/data.mjs';

const web = name('app'); const api = name('pedidos');
await scenario(import.meta.url, {
  title: 'APM > Services: open a service detail from the list',
  objetivo: 'Clicking the service row leads to the detail with the same numbers as the list, the endpoints and the level-1 map.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `app -> pedidos`: 24 x `GET /pedidos` (6 errors) and 12 x `POST /pedidos`', 'Open APM > Services, filter by the RUN `pedidos`', 'Click the row', 'Check the URL, the Requests/Errors/Latency cards and Top endpoints', 'Click "All endpoints"'],
  entrada: '- 24 x `GET /pedidos` 50 ms (6 with HTTP 500, `DbTimeout: pool exhausted`)\n- 12 x `POST /pedidos` 120 ms\n- total 36 calls, 6 errors (16.7 %)',
  esperado: ['URL `/services/qa-s-<RUN>-pedidos`', 'Page with Requests, Errors, Latency, `GET /pedidos` and `POST /pedidos`', 'Level-1 map shows the caller `app`', 'No JS exception and no 5xx'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(24, { op: '/pedidos', errors: 6, errorType: 'DbTimeout', errorMessage: 'pool exhausted', durMs: 50, startAgoMs: 180000, spreadMs: 1500 }),
    ...requests(12, { op: '/pedidos', method: 'POST', durMs: 120, startAgoMs: 170000, spreadMs: 1500 }),
  ] });
  const w = await waitService(c, api, { calls: 36 });
  f.check('API: 36 calls and 6 errors (16.7 %)', w.done && Math.abs(w.s.error_rate - 6 / 36) < 0.01, `${w.n} calls, error ${w.s?.error_rate}`);
  const t = await f.desk('/services?range=15m');
  await t.type('Filter services', api);
  await t.clickRow(api);
  t.expectUrl(new RegExp(`/services/${api}`));
  await t.see(['Requests', 'Errors', 'Latency', 'GET /pedidos', 'POST /pedidos']);
  await t.see(web, { label: 'level-1 map shows the caller app', timeout: 45000 });
  await t.shot('detalhe-kpis', { text: 'Requests' }, 'Service requests, errors and latency');
  await t.shot('detalhe-endpoints', { text: 'Top endpoints' }, 'Top endpoints: GET and POST /pedidos');
  await t.click('All endpoints');
  await t.see('POST /pedidos', { label: '"All endpoints" lists the endpoints' });
  t.clean();
});
