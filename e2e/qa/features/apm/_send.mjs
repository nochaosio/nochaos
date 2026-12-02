// Known traffic for the APM subfeatures (reuses lib/traffic.mjs).
import { ingest, otlpTraces, randHex } from '../../../lib/oop.mjs';
import { buildRequests } from '../../../lib/traffic.mjs';
export { requests } from '../../../lib/traffic.mjs';

export async function send(f, c, key, opts, label = 'traffic') {
  const built = buildRequests(opts);
  const st = [];
  for (const b of built.bodies) st.push((await ingest(c, key, 'traces', b)).status);
  f.check(`${label} ingestion accepted (HTTP 200)`, st.every((x) => x === 200), st.join(','));
  return built;
}

// Retry storm in the previous full minute: n requests from web, each with 3
// CLIENT attempts to api (2 fail with 503, the last one succeeds). Same shape as suites/apm.
export async function retryStorm(f, c, key, web, api, n = 12) {
  const minute = Date.now() - (Date.now() % 60000) - 60000;
  const ago = (t) => Date.now() - t;
  const webSpans = []; const apiSpans = [];
  for (let i = 0; i < n; i++) {
    const traceId = randHex(32); const parent = randHex(16); const t0 = minute + 2000 + i * 4000;
    webSpans.push({ traceId, spanId: parent, name: 'POST /checkout', kind: 2, startMs: ago(t0), durMs: 900, attrs: { 'http.request.method': 'POST', 'http.route': '/checkout', 'http.response.status_code': 200 } });
    for (let a = 0; a < 3; a++) {
      const fail = a < 2; const cs = randHex(16); const st = t0 + 10 + a * 250;
      webSpans.push({ traceId, spanId: cs, parentSpanId: parent, name: 'POST /api/payments', kind: 3, startMs: ago(st), durMs: 200, error: fail,
        attrs: { 'http.request.method': 'POST', 'http.route': '/api/payments', 'http.response.status_code': fail ? 503 : 200, 'server.address': api, 'peer.service': api, 'http.request.resend_count': a } });
      apiSpans.push({ traceId, spanId: randHex(16), parentSpanId: cs, name: 'POST /api/payments', kind: 2, startMs: ago(st + 2), durMs: 190, error: fail ? 'upstream unavailable' : false,
        attrs: { 'http.request.method': 'POST', 'http.route': '/api/payments', 'http.response.status_code': fail ? 503 : 200 } });
    }
  }
  const res = (svc) => ({ 'service.name': svc, 'service.version': '2.0.0' });
  const sr = [(await ingest(c, key, 'traces', otlpTraces(res(web), webSpans))).status, (await ingest(c, key, 'traces', otlpTraces(res(api), apiSpans))).status];
  f.check('retry storm ingestion accepted (HTTP 200)', sr.every((x) => x === 200), sr.join(','));
}
