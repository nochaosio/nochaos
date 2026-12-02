// APM > Traces, scenario 01: picking service, operation and minimum duration in the search form
// returns exactly the sent traces that match, and the URL keeps the filters.
import { scenario, sleep } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitTraces, resultTitle } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Traces: search by service, operation and minimum duration',
  objetivo: 'As in the Datadog/Jaeger Trace Explorer: filter by service, then by operation and by minimum duration, with the exact count and a shareable URL.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> api`: 20 x `GET /api/cart` (20 ms) and 8 x `POST /api/checkout` (5 of 40 ms, 3 of 400 ms)', 'Open APM > Traces', 'Pick the api in "Service"', 'Pick `POST /api/checkout` in "Operation"', 'Type `200ms` in "Min duration"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`\n- 20 x `GET /api/cart`, 20 ms\n- 8 x `POST /api/checkout`: 5 of 40 ms and 3 of 400 ms\n- each trace: CLIENT (web), SERVER (api), `SELECT orders`',
  esperado: ['Service api: "28 traces"', 'Operation POST /api/checkout: "8 traces", URL with `operation=`', 'Min duration 200ms: "3 traces", URL with `minDuration=200ms`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(20, { op: '/api/cart', durMs: 20, startAgoMs: 120000, spreadMs: 1000 }),
    ...requests(5, { op: '/api/checkout', method: 'POST', durMs: 40, startAgoMs: 90000, spreadMs: 1000 }),
    ...requests(3, { op: '/api/checkout', method: 'POST', durMs: 400, startAgoMs: 80000, spreadMs: 1000 }),
  ] });
  const w = await waitTraces(c, api, 28);
  f.check('API: search lists 28 api traces', w.n === 28, `${w.n} of 28`);
  const t = await f.desk('/traces?range=15m');
  await t.select('Service', api, { label: `choose ${api} in "Service"` });
  await t.see(/\b28 traces\b/, { label: 'service api: "28 traces"' });
  t.expectUrl(new RegExp(`service=${api}`));
  await sleep(1000);
  await t.select('Operation', 'POST /api/checkout');
  await t.see(/\b8 traces\b/, { label: 'operation POST /api/checkout: "8 traces"' });
  const ops = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText));
  f.ui('list only has POST /api/checkout (GET /api/cart disappears)', ops.length === 8 && ops.every((x) => x.includes('POST /api/checkout')), `${ops.length} rows, ${ops.filter((x) => x.includes('GET /api/cart')).length} with GET /api/cart`);
  t.expectUrl(/operation=POST[+ ]\/api\/checkout/);
  await t.type('e.g. 300ms', '200ms');
  await sleep(1500);
  await t.see(/\b3 traces\b/, { label: 'Min duration 200ms: "3 traces"' });
  t.expectUrl(/minDuration=200ms/);
  f.info('result title', await resultTitle(t));
  await t.shot('busca-filtrada', { selector: '#main table' }, 'POST /api/checkout with duration >= 200 ms: 3 traces');
  await t.type('e.g. 300ms', '2x');
  const bad = await t.page.$eval('input[placeholder="e.g. 300ms"]', (e) => getComputedStyle(e).borderColor).catch(() => '');
  f.info('invalid duration "2x": field border', bad);
  await t.see(/\b3 traces\b/, { label: 'invalid duration does not change the result (still 3)' });
  t.clean();
});
