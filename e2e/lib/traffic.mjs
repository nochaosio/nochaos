// Realistic request traffic with known totals: each request is a trace with
// a CLIENT span in the caller and a SERVER span in the callee (so RED, the
// service map and the service graph all have something to count), plus a
// DB span under the server. Errors carry an exception event like the SDKs
// record it.
import { ingest, otlpTraces, randHex } from './oop.mjs';

// requests: [{ op, error, durMs, agoMs }]
export function buildRequests({ caller, callee, version = '1.0.0', environment, requests }) {
  const callerSpans = [];
  const calleeSpans = [];
  const traceIds = [];
  for (const [i, r] of requests.entries()) {
    const traceId = randHex(32);
    traceIds.push(traceId);
    const client = randHex(16);
    const server = randHex(16);
    const start = r.agoMs ?? 20000 + i * 50;
    const dur = r.durMs ?? 40;
    const http = { 'http.request.method': r.method || 'GET', 'http.route': r.op, 'url.path': r.op, 'http.response.status_code': r.error ? 500 : 200 };
    callerSpans.push({ traceId, spanId: client, name: `${r.method || 'GET'} ${r.op}`, kind: 3, startMs: start, durMs: dur + 4, error: !!r.error,
      attrs: { ...http, 'server.address': callee, 'peer.service': callee } });
    calleeSpans.push({ traceId, spanId: server, parentSpanId: client, name: `${r.method || 'GET'} ${r.op}`, kind: 2, startMs: start - 2, durMs: dur, error: r.error ? (r.errorMessage || 'boom') : false,
      attrs: http,
      events: r.error ? [{ name: 'exception', attrs: { 'exception.type': r.errorType || 'RuntimeError', 'exception.message': r.errorMessage || 'boom', 'exception.stacktrace': `${r.errorType || 'RuntimeError'}: ${r.errorMessage || 'boom'}\n    at handler (${callee}/app.js:42:7)\n    at route (${callee}/router.js:10:3)` } }] : [] });
    calleeSpans.push({ traceId, spanId: randHex(16), parentSpanId: server, name: 'SELECT orders', kind: 3, startMs: start - 4, durMs: Math.max(1, dur / 4),
      attrs: { 'db.system.name': 'postgresql', 'db.query.text': 'SELECT * FROM orders WHERE id = $1', 'db.namespace': 'shop' } });
  }
  const res = (svc) => ({ 'service.name': svc, 'service.version': version, ...(environment ? { 'deployment.environment.name': environment } : {}), 'telemetry.sdk.language': 'nodejs' });
  return {
    traceIds,
    bodies: [otlpTraces(res(caller), callerSpans), otlpTraces(res(callee), calleeSpans)],
    // What the callee's RED must count: SERVER spans only.
    expect: { calls: requests.length, errors: requests.filter((r) => r.error).length },
  };
}

export async function sendRequests(c, key, opts) {
  const built = buildRequests(opts);
  const statuses = [];
  for (const b of built.bodies) statuses.push((await ingest(c, key, 'traces', b)).status);
  return { ...built, statuses, ok: statuses.every((s) => s === 200) };
}

// n requests to the same op, the first `errors` of them failing.
export const requests = (n, { op = '/api/orders', errors = 0, durMs = 40, spreadMs = 50, startAgoMs = 20000, ...rest } = {}) =>
  Array.from({ length: n }, (_, i) => ({ op, error: i < errors, durMs: typeof durMs === 'function' ? durMs(i) : durMs, agoMs: startAgoMs + i * spreadMs, ...rest }));
