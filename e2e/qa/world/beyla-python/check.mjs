// Beyla scenario: exact RED, traces and HTTP metrics from eBPF alone.
import { login, suite, poll, red, traces, trace, spanTag, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-beyla-${run}`;
const s = suite('beyla-python');
await s.run(async () => {
  const c = await login();
  const r = await poll(() => red(c, svc), (x) => x?.requests >= 25, { timeout: 240000 });
  s.check('RED: 25 requests, 5 errors (no SDK in the app)', r?.requests === 25 && r?.errors === 5, JSON.stringify(r && { r: r.requests, e: r.errors }));
  const list = await poll(() => traces(c, `service=${encodeURIComponent(svc)}`), (l) => l.length >= 25, { timeout: 90000 });
  const ops = list.reduce((a, t) => ({ ...a, [t.operation]: (a[t.operation] || 0) + 1 }), {});
  s.check('traces: 20 GET /work + 5 GET /error', list.length === 25 && ops['GET /work'] === 20 && ops['GET /error'] === 5, JSON.stringify(ops));
  const w = await trace(c, list.find((t) => t.operation === 'GET /work')?.trace_id);
  const kinds = (w?.spans || []).map((x) => `${spanTag(x, 'span.kind')}:${x.operationName}`);
  s.check('a /work trace: SERVER span + CLIENT call to inventory', kinds.some((k) => k.startsWith('server:')) && kinds.some((k) => k.startsWith('client:')), kinds.join(' | '));
  const errs = await traces(c, `service=${encodeURIComponent(svc)}&errors=true`);
  s.check('error filter: 5 traces', errs.length === 5, errs.length);
  const m = await poll(async () => Object.fromEntries((await c.promql(`sum by (http_response_status_code) (max_over_time(http_server_request_duration_seconds_count{service_name="${svc}"}[15m]))`)).map((x) => [x.metric.http_response_status_code, Number(x.value[1])])), (v) => (v['200'] || 0) + (v['500'] || 0) >= 25, { timeout: 120000, every: 10000 });
  s.check('metrics: http.server.request.duration count 200 x20, 500 x5', m['200'] === 20 && m['500'] === 5, JSON.stringify(m));
  const cm = await c.promql(`sum(max_over_time(http_client_request_duration_seconds_count{service_name="${svc}"}[15m]))`);
  s.check('metrics: http.client.request.duration count 20 (calls to inventory)', Number(cm[0]?.value[1]) === 20, cm[0]?.value[1]);
  await shots(c, 'beyla-python', [
    { path: `/services/${encodeURIComponent(svc)}?range=15m`, wait: svc, settle: 4000, name: 'service' },
    { path: `/traces/${list.find((t) => t.operation === 'GET /work')?.trace_id}?range=15m`, wait: 'Waterfall', settle: 3000, name: 'trace-work' },
  ]);
});
