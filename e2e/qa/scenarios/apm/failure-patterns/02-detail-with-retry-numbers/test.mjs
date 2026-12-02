// APM > Failure patterns, scenario 02: the retry storm detail shows retry figures that match
// what was sent and leads to the map of the called service.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { retryStorm, waitPattern } from '../_data.mjs';

const web = name('web'); const api = name('api');
const facts = (t) => t.page.evaluate(() => {
  const card = [...document.querySelectorAll('#main .card')].find((c) => c.querySelector('.card-header, header')?.innerText.includes('Retry figures'));
  if (!card) return {};
  // Each fact is a "label<TAB>value" line.
  return Object.fromEntries(card.innerText.split('\n').filter((l) => l.includes('\t')).map((l) => l.split('\t').map((x) => x.trim())).map(([k, ...v]) => [k, v.join(' ')]));
});
await scenario(import.meta.url, {
  title: 'APM > Failure patterns: retry storm detail with the numbers',
  objetivo: 'When opening the episode, the person needs the evidence: how many calls, how many were retries, how many attempts per request, and a path to the map.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment', 'Flink failure patterns job running'],
  passos: ['Send the retry storm (12 req x 3 attempts, 2 fail with 503)', 'Wait for the pattern in the API', 'Open the list, filter by the api and click the row', 'Check URL, title, summary under the title and "Retry figures"', 'Click "Service map"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`: 12 requests, 36 `POST /api/payments` calls, 24 with 503 (66.7 %), 24 retries (`http.request.resend_count` 1 and 2)',
  esperado: ['URL `/failure-patterns/<id>`', 'Title "Retry storm web → api", API summary on the line under the title', 'Retry figures: Calls 36, Retry calls 24, Retried requests 12, 3.0× attempts per retried request', '"Service map" leads to `/service-map?service=<api>`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await retryStorm(f, c, key, web, api);
  const w = await waitPattern(c, web, api);
  f.check('API: retry storm web -> api detected', w.done, w.p ? w.p.summary : 'not detected in 7 min');
  const ev = w.p ? (await c.get(`/api/failure-patterns/${w.p.id}`)).json?.evidence || {} : {};
  f.info('API evidence', JSON.stringify({ calls: ev.calls, retry_calls: ev.retry_calls, retried_requests: ev.retried_requests, attempts: ev.attempts_per_retried_request, error_rate: ev.error_rate, explicit_resends: ev.explicit_resends }));
  f.check('API: 36 calls, 24 retries, 12 retried requests', Number(ev.calls) === 36 && Number(ev.retry_calls) === 24 && Number(ev.retried_requests) === 12, `calls ${ev.calls}, retry_calls ${ev.retry_calls}, retried ${ev.retried_requests}`);
  const t = await f.desk('/failure-patterns?range=1h');
  await t.type('Filter by service or text', api);
  // The row has shortcuts (links) in the last column: click the type cell, like a person.
  await t.clickRow('Retry storm', { selector: '#main tbody tr td.first', label: 'click the episode row' });
  t.expectUrl(new RegExp(`/failure-patterns/${w.p?.id ?? '.+'}`));
  await t.see(['Retry storm', `${web} → ${api}`, 'Retry figures', 'Attempts per request'], { label: 'detail with title, figures and histogram' });
  const meta = await t.page.$eval('#main .page-meta', (x) => x.innerText.trim()).catch(() => '');
  f.ui('API summary on the line under the title', !!w.p && meta === w.p.summary, meta);
  const k = await facts(t);
  f.ui('Retry figures: Calls 36', k.Calls === '36', JSON.stringify(k));
  f.ui('Retry figures: Retry calls 24', k['Retry calls'] === '24', k['Retry calls']);
  f.ui('Retry figures: Retried requests 12', k['Retried requests'] === '12', k['Retried requests']);
  f.ui('Retry figures: 3.0× attempts per retried request', k['Attempts per retried request'] === '3.0×', k['Attempts per retried request']);
  await t.shot('retry-figures', { text: 'Retry figures' }, 'Retry storm figures');
  await t.shot('histograma', { text: 'Attempts per request' }, 'Attempts per request');
  await t.click('Service map', { within: '#main' });
  t.expectUrl(new RegExp(`/service-map.*service=${api}`));
  t.clean();
});
