// APM > Traces, scenario 02: the "Errors only" button keeps only the traces with errors, with the exact
// count and hint, and "All traces" brings everything back.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitTraces } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Traces: filter only traces with errors',
  objetivo: 'On call, the first filter is "errors only": the list must shrink to exactly the traces that failed, all with an error badge.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> api`: 25 x `GET /api/cart`, 5 with errors (`TimeoutError: upstream timeout`)', 'Open `/traces?service=<api>`', 'Check "30 traces" and "5 with errors"', 'Click "Errors only"', 'Check the URL, "5 traces" and the error badge on each row', 'Click "All traces"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 25 x `GET /api/cart` 20 ms\n- 5 x `GET /api/cart` 250 ms with HTTP 500 and exception `TimeoutError: upstream timeout`',
  esperado: ['No filter: "30 traces", hint "5 with errors"', 'Errors only: URL `errors=true`, 5 rows, all with the "error" badge', 'All traces: 30 rows again'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(5, { op: '/api/cart', errors: 5, durMs: 250, errorType: 'TimeoutError', errorMessage: 'upstream timeout', startAgoMs: 120000, spreadMs: 1000 }),
    ...requests(25, { op: '/api/cart', durMs: 20, startAgoMs: 110000, spreadMs: 1000 }),
  ] });
  const w = await waitTraces(c, api, 30); const e = await waitTraces(c, api, 5, { errors: true, timeout: 60000 });
  f.check('API: 30 traces, 5 with errors', w.n === 30 && e.n === 5, `${w.n} traces, ${e.n} with errors`);
  const t = await f.desk(`/traces?range=15m&service=${encodeURIComponent(api)}`);
  await t.see([/\b30 traces\b/, '5 with errors'], { label: 'no filter: "30 traces" and "5 with errors"' });
  f.ui('no filter: 30 rows', (await t.rows()) === 30, `${await t.rows()} rows`);
  await t.click('Errors only', { within: '#main .segmented' });
  t.expectUrl(/errors=true/);
  await t.see(/\b5 traces\b/, { label: 'Errors only: "5 traces"' });
  const badges = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => !!x.querySelector('.badge.error')));
  f.ui('Errors only: 5 rows, all with an error badge', badges.length === 5 && badges.every(Boolean), `${badges.length} rows, ${badges.filter(Boolean).length} with a badge`);
  await t.shot('so-erros', { selector: '#main table' }, 'Errors only: the 5 traces with errors');
  await t.click('All traces', { within: '#main .segmented' });
  await t.see(/\b30 traces\b/, { label: 'All traces: "30 traces" again' });
  f.ui('All traces: URL without errors=true', !/errors=true/.test(t.page.url()), decodeURIComponent(t.page.url()));
  t.clean();
});
