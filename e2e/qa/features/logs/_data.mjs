// 50 known lines in 3 templates (same design as suites/logs).
import { ingest, otlpLogs, randHex } from '../../../lib/oop.mjs';
export async function sendLogs(f, c, key, svc) {
  const traceId = randHex(32);
  const ip = (i) => `10.1.${i % 250}.${(i * 7) % 250}`;
  const logins = Array.from({ length: 30 }, (_, i) => ({ body: `user ${1000 + i} logged in from ${ip(i)}`, severity: 'INFO', agoMs: 90000 - i * 1000, attrs: { 'http.route': '/login', 'user.id': String(1000 + i) } }));
  const payments = Array.from({ length: 15 }, (_, i) => ({ body: `payment ${50000 + i} failed: timeout after ${200 + i * 10} ms`, severity: 'ERROR', agoMs: 80000 - i * 1000, attrs: { 'http.route': '/checkout' }, ...(i < 5 ? { traceId, spanId: randHex(16) } : {}) }));
  const cache = Array.from({ length: 5 }, (_, i) => ({ body: `cache miss for key product:${700 + i}`, severity: 'WARN', agoMs: 70000 - i * 1000 }));
  const res = { 'service.name': svc, 'service.version': '1.4.2', 'host.name': 'qa-logs-host-1' };
  const st = [];
  st.push((await ingest(c, key, 'logs', otlpLogs(res, logins), { gzip: true })).status);
  st.push((await ingest(c, key, 'logs', otlpLogs(res, payments))).status);
  st.push((await ingest(c, key, 'logs', otlpLogs(res, cache))).status);
  f.check('ingestion of the 50 lines (gzip and JSON) accepted', st.every((x) => x === 200), st.join(','));
  return { traceId };
}
