// Known data for the scenarios: request traffic (traces with
// CLIENT -> SERVER -> DB), logs and events. Names carry the scenario's
// RUN_ID (prefix qa-s), so each scenario only sees what it sent.
import { CFG, until, ingest, otlpLogs, otlpMetrics, randHex, agoNs, ndjson } from '../../../lib/oop.mjs';
import { buildRequests, requests } from '../../../lib/traffic.mjs';
export { requests, until, ingest, otlpLogs, otlpMetrics, randHex, agoNs, ndjson };

/** Unique scenario name: qa-s-<RUN>-<suffix>. */
export const name = (suffix) => `qa-s-${CFG.runId}-${suffix}`;

/** Sends caller -> callee requests and checks that ingestion returns 200. */
export async function traffic(f, c, key, opts, label = 'traffic') {
  const built = buildRequests(opts);
  const st = [];
  for (const b of built.bodies) st.push((await ingest(c, key, 'traces', b)).status);
  f.check(`${label} ingestion accepted (HTTP 200)`, st.every((x) => x === 200), st.join(','));
  return built;
}

/** Waits until the service shows up in RED (/api/red/services) with `calls` calls. */
export async function waitService(c, svc, { calls, range = '15m', timeout = 240000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/red/services?range=${range}`);
    const s = (r.json?.services || []).find((x) => x.service === svc);
    const n = s ? Math.round(s.rps * ({ '5m': 300, '15m': 900, '1h': 3600 }[range] || 900)) : 0;
    return { done: !!s && (calls == null || n >= calls), s, n };
  }, { timeout, every: 4000 });
}

/** OTLP log lines: [{ body, severity, agoMs, attrs, traceId, spanId }]. */
export async function logs(f, c, key, resource, records, label = 'logs') {
  const r = await ingest(c, key, 'logs', otlpLogs(resource, records));
  f.check(`${label} ingestion accepted (HTTP 200)`, r.status === 200, `HTTP ${r.status}`);
  return r;
}
