// Shared by the MCP suite: a minimal MCP client (Streamable HTTP, JSON-RPC)
// and the telemetry seeded with known totals (the ground truth every answer
// is graded against).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CFG, ROOT, ingest, otlpLogs, otlpMetrics } from '../../lib/oop.mjs';
import { buildRequests, requests } from '../../lib/traffic.mjs';

// The second environment the seed uses (an account at its environment limit passes one it has).
export const SECOND_ENV = process.env.MCP_SECOND_ENV || 'staging';

export const MCP_URL = `${CFG.url}/mcp`;
// What the installation announces (its public address), when the tests reach
// it another way (OOP_PUBLIC_URL).
export const PUBLIC_MCP_URL = `${CFG.publicUrl || CFG.url}/mcp`;
// Under OUT_DIR: two runs at once (a local stack and a cluster) must not read
// each other's seed, or they look up traces of the other installation.
export const seedPath = join(CFG.out, 'mcp', 'seed.json');
export const loadSeed = () => (existsSync(seedPath) ? JSON.parse(readFileSync(seedPath, 'utf8')) : null);

// --- MCP client -------------------------------------------------------------------
export class McpClient {
  constructor(key, url = MCP_URL) { this.key = key; this.url = url; this.id = 0; }
  async raw(body, { key = this.key, method = 'POST' } = {}) {
    const res = await fetch(this.url, {
      method,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  async rpc(method, params) {
    const r = await this.raw({ jsonrpc: '2.0', id: ++this.id, method, ...(params ? { params } : {}) });
    return { ...r, result: r.json?.result, error: r.json?.error };
  }
  initialize() { return this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nochaos-e2e', version: '1' } }); }
  // A tool call: { status, isError, text, data (parsed JSON of the text) }.
  async call(name, args = {}) {
    const r = await this.rpc('tools/call', { name, arguments: args });
    const text = r.result?.content?.[0]?.text ?? r.error?.message ?? r.text;
    // Results come wrapped as untrusted data (platform docs/mcp.md, Security model).
    const inner = String(text ?? '').match(/^<untrusted-telemetry[^>]*>\n([\s\S]*)\n<\/untrusted-telemetry>/)?.[1] ?? text;
    let data = null;
    try { data = JSON.parse(inner); } catch { /* error text */ }
    return { status: r.status, isError: r.result?.isError ?? !!r.error, text, data, error: r.error };
  }
}

// --- ground truth -----------------------------------------------------------------
// Names end with the run id, so a run never counts another run's data.
export function plan(run) {
  const svc = (n) => `${n}-${run}`;
  return {
    run,
    storefront: svc('storefront'), checkout: svc('checkout'), catalog: svc('catalog'), ghost: svc('payments'),
    production: {
      checkout: { calls: 100, errors: 10, ops: { 'GET /cart': 60, 'POST /checkout': 40 } },
      catalog: { calls: 120, errors: 2 },
    },
    staging: { checkout: { calls: 15, errors: 0 } },
    errors: { PaymentDeclined: 10, TimeoutError: 2 },
    logs: { INFO: 25, ERROR: 10, WARN: 4 },
    metric: 'mcp_e2e_queue_depth',
    queues: { orders: 37, emails: 5 },
  };
}

// Sends the seeded telemetry with production and staging keys. Spans are
// 5-30 s old: VictoriaTraces builds the service graph every 30 s from the
// last minute only (-servicegraph.taskLookbehind=1m), so older spans count
// in RED, traces and errors but never become service map edges.
/**
 * The privacy rule "email" off while the suite seeds, and the policy put back
 * as it was found when the suite ends. A community installation keeps one
 * organization across runs: a rule left on by an earlier run masked the
 * seeded e-mail at ingestion and made get_trace (masked for AI clients)
 * differ from the portal's view.
 */
export async function emailRuleOff(s, c) {
  const found = (await c.get('/api/privacy')).json;
  if (!found?.rules) return;
  const off = found.rules.map((r) => (r.name === 'email' ? { ...r, enabled: false } : r));
  if (JSON.stringify(off) !== JSON.stringify(found.rules)) await c.put('/api/privacy', { ...found, rules: off });
  s.onCleanup(async () => { await c.put('/api/privacy', found); });
}

export async function seed(c, keys, p) {
  const statuses = [];
  const send = async (key, signal, body) => statuses.push((await ingest(c, key, signal, body)).status);
  // production: storefront -> checkout (GET /cart 60 ok, POST /checkout 40 with 10 PaymentDeclined, slow)
  const co = buildRequests({ caller: p.storefront, callee: p.checkout, environment: 'production', requests: [
    ...requests(60, { op: '/cart', durMs: (i) => 20 + (i % 20), startAgoMs: 5000, spreadMs: 200 }),
    ...requests(40, { op: '/checkout', method: 'POST', errors: 10, errorType: 'PaymentDeclined', errorMessage: 'card declined by issuer', durMs: (i) => 180 + (i % 40), startAgoMs: 17000, spreadMs: 250 }),
  ] });
  // production: storefront -> catalog (GET /products 120, 2 TimeoutError)
  const ca = buildRequests({ caller: p.storefront, callee: p.catalog, environment: 'production', requests:
    requests(120, { op: '/products', errors: 2, errorType: 'TimeoutError', errorMessage: 'upstream inventory timed out', durMs: (i) => 10 + (i % 10), startAgoMs: 5000, spreadMs: 200 }) });
  for (const b of [...co.bodies, ...ca.bodies]) await send(keys.production, 'traces', b);
  // staging: checkout GET /cart 15
  const st = buildRequests({ caller: p.storefront, callee: p.checkout, environment: SECOND_ENV, requests: requests(15, { op: '/cart', durMs: 25, startAgoMs: 6000, spreadMs: 500 }) });
  for (const b of st.bodies) await send(keys.staging, 'traces', b);

  const res = { 'service.name': p.checkout, 'service.version': '1.0.0', 'deployment.environment.name': 'production' };
  const lines = [
    ...Array.from({ length: p.logs.INFO }, (_, i) => ({ body: `order ${7000 + i} placed`, severity: 'INFO', agoMs: 200000 - i * 3000 })),
    ...Array.from({ length: p.logs.ERROR }, (_, i) => ({ body: `payment failed for order ${8000 + i}: card declined by issuer`, severity: 'ERROR', agoMs: 190000 - i * 3000 })),
    ...Array.from({ length: p.logs.WARN }, (_, i) => ({ body: `slow query on orders took ${900 + i * 50} ms`, severity: 'WARN', agoMs: 180000 - i * 3000 })),
  ];
  await send(keys.production, 'logs', otlpLogs(res, lines));

  const times = [120000, 60000, 1000];
  await send(keys.production, 'metrics', otlpMetrics({ 'service.name': p.checkout, 'deployment.environment.name': 'production' }, [
    { name: 'mcp.e2e.queue.depth', type: 'gauge', points: times.flatMap((agoMs) => Object.entries(p.queues).map(([queue, value]) => ({ agoMs, value, attrs: { queue, run: p.run } }))) },
  ]));
  return { statuses, traceIds: { checkout: co.traceIds, catalog: ca.traceIds }, sentAt: new Date().toISOString() };
}

export function saveSeed(s) { mkdirSync(dirname(seedPath), { recursive: true }); writeFileSync(seedPath, JSON.stringify(s, null, 2)); }
