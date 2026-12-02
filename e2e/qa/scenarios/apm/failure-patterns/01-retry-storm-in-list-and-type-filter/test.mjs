// APM > Failure patterns, scenario 01: a retry storm sent shows up in the list with caller, callee and
// summary; the "Retry storms" type filter keeps it and "Circuit breakers" hides it.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { retryStorm, waitPattern } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Failure patterns: retry storm detected and filter by type',
  objetivo: 'A client that repeats failing calls multiplies the load; the page must show the episode on its own (as Dynatrace Davis points to the cause) and filter by pattern type.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment', 'Flink failure patterns job running'],
  passos: ['In the previous full minute, send 12 web `POST /checkout`, each with 3 `POST /api/payments` attempts to the api (2 x 503, the 3rd ok)', 'Wait for the pattern in the API (up to 7 min)', 'Open APM > Failure patterns and filter by the api', 'Check the row (Retry storm, web → api, summary)', 'Click "Retry storms" and then "Circuit breakers"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`: 12 requests x 3 attempts = 36 CLIENT calls, 24 with 503, `http.request.resend_count` 0..2',
  esperado: ['API: pattern `retry_storm` web -> api', 'Row "Retry storm" with `web → api` and `POST /api/payments`', 'Retry storms: URL `kind=retry_storm`, the row stays', 'Circuit breakers: "Nothing matches these filters"'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await retryStorm(f, c, key, web, api);
  const w = await waitPattern(c, web, api);
  f.check('API: retry storm web -> api detected', w.done, w.p ? w.p.summary : 'not detected in 7 min');
  const t = await f.desk('/failure-patterns?range=1h');
  await t.type('Filter by service or text', api);
  const rows = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ')));
  f.ui('1 api episode in the list', rows.length === 1, `${rows.length}`);
  f.ui('row: Retry storm, web → api, POST /api/payments', /Retry storm/.test(rows[0] || '') && (rows[0] || '').includes(`${web} → ${api}`) && (rows[0] || '').includes('POST /api/payments'), rows[0]);
  if (w.p) f.ui('row shows the API summary', (rows[0] || '').includes(w.p.summary.replace(/\s+/g, ' ').slice(0, 40)), w.p.summary);
  await t.shot('episodio', { selector: '#main table' }, 'Retry storm web → api in the list');
  await t.click('Retry storms', { within: '#main' });
  t.expectUrl(/kind=retry_storm/);
  await t.see(api, { label: 'Retry storms filter keeps the episode' });
  await t.click('Circuit breakers', { within: '#main .segmented' });
  t.expectUrl(/kind=circuit_breaker/);
  await t.see('Nothing matches these filters', { label: 'Circuit breakers filter: "Nothing matches these filters"' });
  await t.notSee(api, { label: 'Circuit breakers filter hides the retry storm' });
  t.clean();
});
