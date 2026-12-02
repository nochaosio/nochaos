// APM > Traces: trace search by service, error filter and the detail (waterfall).
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { send, requests } from '../_send.mjs';

const R = CFG.runId;
const web = `qa-tr-${R}-web`; const api = `qa-tr-${R}-api`;
const SPEC = {
  title: 'APM > Traces',
  objetivo: 'Verify trace search (service, operation, errors only, duration) and the detail of a trace with the exact span tree.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment'],
  passos: ['Send 30 `web -> api` requests (5 with an error; 3 spans per trace)', 'List trace services and operations', 'Search api traces (all and errors only)', 'Search with a minimum duration of 100 ms', 'Open the detail of a trace', 'Open `/traces` with the service filter, `/traces/<id>` and the empty state'],
  entrada: '- `qa-tr-<RUN>-web` -> `qa-tr-<RUN>-api`, 25 x `GET /api/cart` 20 ms + 5 x `GET /api/cart` with a 250 ms error (exception `TimeoutError: upstream timeout`), from 3 min ago onward\n- Spans per trace: CLIENT (web), SERVER (api), `SELECT orders` (db)',
  esperado: ['`/api/traces/services` contains web and api', 'operation `GET /api/cart` listed', '30 api traces; 5 with the error filter', 'with duration >= 100 ms: 5 traces', 'detail with 3 spans, 2 services', 'screen lists the traces and the waterfall shows `SELECT orders`'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const reqs = [...requests(25, { op: '/api/cart', durMs: 20, startAgoMs: 180000, spreadMs: 1000 }), ...requests(5, { op: '/api/cart', errors: 5, durMs: 250, errorType: 'TimeoutError', errorMessage: 'upstream timeout', startAgoMs: 150000, spreadMs: 1000 })];
  const b = await send(f, c, key, { caller: web, callee: api, requests: reqs });
  const svcs = await until(async () => { const r = await c.get('/api/traces/services'); return { done: [web, api].every((x) => (r.json || []).includes(x)), r }; }, { timeout: 180000 });
  f.check('trace services: web and api', svcs.done);
  const ops = await c.get(`/api/traces/operations?service=${encodeURIComponent(api)}`);
  f.check('api operations: GET /api/cart', JSON.stringify(ops.json).includes('GET /api/cart'), JSON.stringify(ops.json).slice(0, 120));
  const ts = await until(async () => { const r = await c.get(`/api/traces/search?service=${encodeURIComponent(api)}&range=15m&limit=100`); return { done: (r.json || []).length >= 30, l: r.json || [] }; }, { timeout: 180000 });
  f.check('search: 30 api traces', ts.l.length === 30, `${ts.l.length} of 30`);
  const er = await c.get(`/api/traces/search?service=${encodeURIComponent(api)}&range=15m&limit=100&errors=true`);
  f.check('search: errors only = 5', (er.json || []).length === 5 && er.json.every((t) => t.errors > 0), `${er.json?.length} of 5`);
  const slow = await c.get(`/api/traces/search?service=${encodeURIComponent(api)}&range=15m&limit=100&minDuration=100ms`);
  f.check('search: minimum duration 100ms = 5', (slow.json || []).length === 5, `HTTP ${slow.status} ${slow.json?.length ?? slow.text.slice(0, 80)} of 5`);
  const id = b.traceIds[0];
  // The search already lists the trace; the detail (lookup by id) may take longer: measure the delay.
  const tFound = Date.now();
  const first = await c.get(`/api/traces/${id}`);
  f.info('detail right after the search listed the trace', `HTTP ${first.status} ${first.status !== 200 ? first.json?.error || '' : ''}`);
  const one = await until(async () => { const r = await c.get(`/api/traces/${id}`); return { done: r.status === 200, r }; }, { timeout: 180000, every: 3000 });
  const lag = Math.round((Date.now() - tFound) / 1000);
  const spans = one.r?.json?.trace?.spans || [];
  f.check('detail: 3 spans', one.r?.status === 200 && spans.length === 3, `HTTP ${one.r?.status}, ${spans.length} spans, available ${lag} s after showing in the search`);
  f.uxc('trace listed in the search opens right away (no 404)', first.status === 200, `HTTP ${first.status} "${first.json?.error || ''}"; opened after ${lag} s`);
  if (first.status !== 200) f.bug({ sev: 'medium', title: 'Trace just listed in the search opens with 404 "trace not found (it may be older than your retention)"', detail: `The trace shows in /api/traces/search but /api/traces/<id> returns 404 for ~${lag} s; the message blames retention. Reproduced in run ${CFG.runId}.` });
  const bad = await c.get('/api/traces/zzzz');
  f.check('invalid trace id is not a 5xx', bad.status < 500, `HTTP ${bad.status}`);
  await f.screen(`/traces?service=${encodeURIComponent(api)}&range=15m`, { label: 'Traces (search)', expect: ['GET /api/cart'],
    crops: [{ name: 'traces-list', selector: '#main table', maxHeight: 500, caption: 'api trace search result' }, { name: 'traces-histogram', text: 'Duration over time', caption: 'Duration over time' }] });
  await f.screen(`/traces?service=${encodeURIComponent(api)}&range=15m&errors=true`, { label: 'Traces (errors only)', expect: ['GET /api/cart'], variants: ['dark'],
    crops: [{ name: 'traces-errors-only', selector: '#main table', caption: '"Errors only" filter: 5 traces' }] });
  await f.screen(`/traces/${id}`, { label: 'Trace detail', expect: ['SELECT orders', 'Waterfall'],
    crops: [{ name: 'trace-waterfall', text: 'Waterfall', caption: 'Trace waterfall: web CLIENT, api SERVER, SELECT orders' }, { name: 'trace-kpis', text: 'Spans', container: '.kpis, .grid', caption: 'Trace duration, spans and services' }] });
  await f.emptyState(`/traces?service=${encodeURIComponent(api)}&range=15m&env=qa-vazio`, { label: 'Traces with no result', want: /No traces match/i, crop: { name: 'traces-empty', text: 'No traces match', caption: 'Search empty state' } });
});
