// APM > Failure patterns: retry storm detected with evidence.
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { retryStorm } from '../_send.mjs';

const R = CFG.runId;
const web = `qa-fp-${R}-web`; const api = `qa-fp-${R}-api`;
const SPEC = {
  title: 'APM > Failure patterns',
  objetivo: 'Verify the detection of a retry storm (several CLIENT attempts of the same call, failing with 503 and passing on the last one) and the detail with evidence.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment', 'Flink failure patterns job running'],
  passos: ['In the previous full minute, send 12 `POST /checkout` requests from web, each with 3 `POST /api/payments` attempts to api (2 with 503, the 3rd ok, `http.request.resend_count` 0..2)', 'Poll `GET /api/failure-patterns?range=1h` until the web -> api retry storm shows up (up to 5 min)', 'Fetch the detail', 'Open `/failure-patterns` and the detail; empty state'],
  entrada: '- `qa-fp-<RUN>-web` -> `qa-fp-<RUN>-api`: 12 x 3 attempts = 36 calls, 24 with 503',
  esperado: ['Pattern `retry_storm` caller web, callee api', 'Detail with sample traces', 'Screen lists the episode and the detail shows "Retry figures"'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await retryStorm(f, c, key, web, api);
  const fp = await until(async () => {
    const r = await c.get('/api/failure-patterns?range=1h');
    const p = (r.json?.patterns || []).find((x) => x.callee === api && x.caller === web && x.kind === 'retry_storm');
    return { done: !!p, p, r };
  }, { timeout: 360000, every: 10000 });
  f.check('retry storm web -> api detected', fp.done, fp.p ? fp.p.summary : JSON.stringify(fp.r?.json?.counts || {}).slice(0, 160));
  if (fp.p) {
    const d = await c.get(`/api/failure-patterns/${fp.p.id}`);
    f.check('detail with sample traces', d.status === 200 && (d.json?.sample_traces || []).length > 0, `HTTP ${d.status}, ${d.json?.sample_traces?.length} traces`);
    f.info('summary', fp.p.summary);
    await f.screen(`/failure-patterns?range=1h`, { label: 'Failure patterns', expect: [api],
      crops: [{ name: 'fp-kpis', text: 'Retry storms', container: '.kpis, .grid', caption: 'Failure patterns KPIs' }, { name: 'fp-episode', text: api, container: 'tr', caption: 'Retry storm episode web -> api' }] });
    await f.screen(`/failure-patterns/${fp.p.id}`, { label: 'Failure pattern detail', expect: [api, /Retry figures|Attempts per request/i],
      crops: [{ name: 'fp-retry-figures', text: 'Attempts per request', caption: 'Attempts per request' }, { name: 'fp-evidence', text: 'Evidence', caption: 'Evidence' }] });
  } else await f.screen(`/failure-patterns?range=1h`, { label: 'Failure patterns', crops: [{ name: 'fp-list', text: 'Episodes', caption: 'Episode list' }] });
  await f.emptyState('/failure-patterns?range=1h&env=qa-vazio', { label: 'Failure patterns with no data', want: /No failure patterns in this range/i, crop: { name: 'fp-empty', text: 'No failure patterns', caption: 'Empty state' } });
});
