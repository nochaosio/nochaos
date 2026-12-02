// Shared harness for every suite: configuration, the session-aware API
// client, checks with a JSON report, polling, API keys and ingestion.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// config.env (committed defaults) < .env.local (secrets) < real environment.
function loadEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const fileEnv = { ...loadEnvFile(join(ROOT, 'config.env')), ...loadEnvFile(join(ROOT, '.env.local')) };
const env = (k, d = '') => process.env[k] ?? fileEnv[k] ?? d;

export const CFG = {
  url: env('OOP_URL', 'http://localhost:18080').replace(/\/$/, ''),
  ingest: env('OOP_INGEST', ''), // empty: what /api/me says
  // The installation's public address (links in e-mails), when the tests
  // reach it another way, such as a port-forward to a cluster.
  publicUrl: env('OOP_PUBLIC_URL', '').replace(/\/$/, ''),
  // The ingestion address as containers and kind nodes started by the suites
  // reach it, when it differs from OOP_INGEST (a local install on 127.0.0.1).
  containerIngest: env('OOP_CONTAINER_INGEST', ''),
  setup: env('OOP_SETUP', '0') === '1',
  // Stream analytics (Kafka + Flink) run in the installation under test. The
  // default installs have them; OOP_STREAM=0 for a lite install turns the
  // checks of what only they compute into skips.
  stream: env('OOP_STREAM', '1') !== '0',
  organization: env('OOP_ORGANIZATION', 'E2E'),
  email: env('OOP_EMAIL', 'admin@example.com'),
  login: env('OOP_LOGIN'),
  password: env('OOP_PASSWORD'),
  environment: env('OOP_ENVIRONMENT', 'production'),
  runId: env('RUN_ID', `r${Date.now().toString(36)}`),
  out: resolve(ROOT, env('OUT_DIR', 'results')),
  chrome: env('CHROME', '/usr/bin/chromium'),
  headless: env('HEADLESS', '1') !== '0',
  timeoutS: Number(env('WAIT_TIMEOUT_S', '180')),
  kubectl: env('AUDIT_KUBECTL', ''),
  docker: env('DOCKER', 'docker'),
  collectorImage: env('COLLECTOR_IMAGE', 'otel/opentelemetry-collector-contrib:0.139.0'),
  telemetrygenImage: env('TELEMETRYGEN_IMAGE', 'ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:v0.139.0'),
  kindCluster: env('KIND_CLUSTER', 'nochaos-e2e'),
  kind: env('KIND', 'kind'),
  kubectlBin: env('KUBECTL', 'kubectl'),
  helm: env('HELM', 'helm'),
  keepKind: env('KEEP_KIND', '0') === '1',
  recycleKeys: env('RECYCLE_KEYS', '1') === '1',
  get: env,
};

// limit reads a number from /api/me "limits"; zero means the install sets no limit.
export const limit = (me, key) => (me.limits?.[key] > 0 ? me.limits[key] : Infinity);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, { timeout = CFG.timeoutS * 1000, every = 3000 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); } catch (e) { last = { error: e.message }; }
    if (last?.done) return last;
    await sleep(every);
  }
  return last || {};
}

// --- report -------------------------------------------------------------------
export class Suite {
  constructor(name) {
    this.name = name;
    this.results = [];
    this.notes = [];
    this.shots = [];
    this.cleanups = [];
    this.t0 = Date.now();
    this.dir = join(CFG.out, name);
    mkdirSync(this.dir, { recursive: true });
    console.log(`# ${name}  (run ${CFG.runId}, ${CFG.url})`);
  }
  check(name, ok, detail = '') {
    this.results.push({ name, ok: !!ok, detail: String(detail ?? '') });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' && detail != null ? `  — ${detail}` : ''}`);
    return !!ok;
  }
  info(name, detail = '') {
    this.notes.push(`${name}: ${detail}`);
    console.log(`INFO  ${name}  — ${detail}`);
  }
  skip(name, why) {
    this.results.push({ name, ok: true, skipped: true, detail: why });
    console.log(`SKIP  ${name}  — ${why}`);
  }
  // A check of what only the stream analytics compute: a skip without them.
  checkStream(name, ok, detail = '') {
    if (!CFG.stream) { this.skip(name, 'needs stream analytics (OOP_STREAM=0: a lite install)'); return true; }
    return this.check(name, ok, detail);
  }
  onCleanup(fn) { this.cleanups.unshift(fn); }
  async finish() {
    for (const fn of this.cleanups) { try { await fn(); } catch (e) { console.log(`cleanup: ${e.message}`); } }
    const failed = this.results.filter((r) => !r.ok);
    const skipped = this.results.filter((r) => r.skipped).length;
    const report = {
      suite: this.name, run: CFG.runId, url: CFG.url, seconds: Math.round((Date.now() - this.t0) / 1000),
      passed: this.results.length - failed.length - skipped, failed: failed.length, skipped, results: this.results, notes: this.notes, shots: this.shots,
    };
    writeFileSync(join(this.dir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`\n${report.passed}/${this.results.length - skipped} checks passed${skipped ? `, ${skipped} skipped` : ''} in ${report.seconds} s`);
    for (const f of failed) console.log(`  FAIL ${f.name} — ${f.detail}`);
    process.exit(failed.length ? 1 : 0);
  }
  // A suite must never die halfway without a report.
  async run(fn) {
    try { await fn(this); } catch (e) { this.check('suite ran to the end', false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message); }
    await this.finish();
  }
}

// --- API client with a cookie jar ------------------------------------------------
export class Client {
  constructor(label = 'main') { this.label = label; this.jar = new Map(); }
  cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(method, path, body, headers = {}) {
    const res = await fetch(path.startsWith('http') ? path : CFG.url + path, {
      method,
      // The API's CSRF guard: every mutating call is JSON, like the portal's.
      headers: { ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), cookie: this.cookie(), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv, ...attrs] = c.split(';');
      const [k, ...v] = kv.split('=');
      if (attrs.some((a) => /max-age=-1|max-age=0\b/i.test(a))) this.jar.delete(k.trim()); else this.jar.set(k.trim(), v.join('='));
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  put(p, b = {}) { return this.req('PUT', p, b); }
  del(p) { return this.req('DELETE', p); }
  // Grafana datasource proxies the portal embeds (logs = LogsQL, metrics = PromQL).
  async logsql(query, limit = 1000) {
    const r = await this.get(`/grafana/api/datasources/proxy/uid/logs/select/logsql/query?limit=${limit}&query=${encodeURIComponent(query)}`);
    return r.text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  async promql(query) {
    const r = await this.get(`/grafana/api/datasources/proxy/uid/metrics/api/v1/query?query=${encodeURIComponent(query)}`);
    return r.json?.data?.result || [];
  }
}

// Signs in with OOP_LOGIN/OOP_PASSWORD. On a fresh installation OOP_SETUP=1
// makes it first through the first run: with the default admin
// (OOP_LOGIN=admin) the first sign-in as admin / admin and the forced
// password change to OOP_PASSWORD, as in the portal; with DEFAULT_ADMIN=false
// (no organization yet) POST /api/setup, the portal's first-run screen.
export async function login(username = CFG.login, password = CFG.password, id = 'login') {
  const c = new Client(id);
  const r = await c.post('/api/auth/login', { login: username, password });
  if (r.status !== 200) throw new Error(`login ${username}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
  return withMe(c);
}

async function withMe(c) {
  const me = await c.get('/api/me');
  if (me.status !== 200) throw new Error(`/api/me: HTTP ${me.status}`);
  c.me = me.json;
  c.tenant = me.json.tenant.id;
  c.ingest = CFG.ingest || me.json.ingest_url;
  // What the installation shows people (snippets): its own INGEST_URL, even
  // when the tests reach it another way (OOP_INGEST through a tunnel).
  c.shownIngest = me.json.ingest_url || c.ingest;
  c.mode = 'login';
  return c;
}

export async function setupIfNeeded() {
  if (!CFG.setup) return;
  const c = new Client('setup');
  const st = await c.get('/api/setup');
  if (st.status === 200 && st.json?.required) {
    const r = await c.post('/api/setup', { organization: CFG.organization, email: CFG.email, username: CFG.login, password: CFG.password });
    if (![200, 201, 409].includes(r.status)) throw new Error(`first run: HTTP ${r.status} ${r.text.slice(0, 160)}`);
    return;
  }
  if (CFG.login !== 'admin') return;
  const r = await c.post('/api/auth/login', { login: 'admin', password: 'admin' });
  if (r.status !== 200) return; // the default password was already changed
  const ch = await c.post('/api/auth/password', { current_password: 'admin', new_password: CFG.password });
  if (ch.status !== 204) throw new Error(`first password change: HTTP ${ch.status} ${ch.text.slice(0, 160)}`);
}

export async function signIn(suite) {
  if (!CFG.login || !CFG.password) throw new Error('OOP_LOGIN/OOP_PASSWORD are not set (see config.env and .env.local)');
  await setupIfNeeded();
  const c = new Client('login');
  const r = await c.post('/api/auth/login', { login: CFG.login, password: CFG.password });
  suite.check(`sign in as ${CFG.login}`, r.status === 200, `HTTP ${r.status} ${r.json?.error || ''}`);
  const me = await c.get('/api/me');
  if (me.status !== 200) throw new Error(`/api/me: HTTP ${me.status}`);
  c.me = me.json;
  c.tenant = me.json.tenant.id;
  c.ingest = CFG.ingest || me.json.ingest_url;
  // What the installation shows people (snippets): its own INGEST_URL, even
  // when the tests reach it another way (OOP_INGEST through a tunnel).
  c.shownIngest = me.json.ingest_url || c.ingest;
  c.mode = 'login';
  return c;
}

// An API key for the run, revoked when the suite ends. Accounts have at most
// 3 active keys per environment: with RECYCLE_KEYS=1 a key left behind by an
// earlier run of these tests (one that crashed before its cleanup) is
// revoked to make room. Only keys this harness created are ever revoked:
// they are recorded in OUT_DIR/.created-keys.json.
const ledgerPath = () => join(CFG.out, '.created-keys.json');
const ledger = () => { try { return JSON.parse(readFileSync(ledgerPath(), 'utf8')); } catch { return []; } };
const saveLedger = (ids) => { mkdirSync(CFG.out, { recursive: true }); writeFileSync(ledgerPath(), JSON.stringify(ids)); };

export async function apiKey(suite, c, environment = CFG.environment) {
  let r = await c.post('/api/tokens', { environment });
  if (r.status === 409 && CFG.recycleKeys) {
    const mine = new Set(ledger());
    const stale = ((await c.get('/api/tokens')).json || [])
      .filter((t) => !t.revoked_at && t.environment === environment && mine.has(t.id))
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (stale[0]) {
      await c.del(`/api/tokens/${stale[0].id}`);
      suite.info('key limit', `revoked ${stale[0].display}, left by an earlier run`);
      r = await c.post('/api/tokens', { environment });
    }
  }
  if (r.status !== 201) throw new Error(`cannot create an API key in ${environment}: HTTP ${r.status} ${r.text.slice(0, 160)} (at most 3 active keys per environment; revoke one in API keys)`);
  const id = r.json.id ?? r.json.token?.id;
  saveLedger([...ledger(), id]);
  suite.onCleanup(async () => {
    const d = await c.del(`/api/tokens/${id}`);
    if ([200, 204, 404].includes(d.status)) saveLedger(ledger().filter((x) => x !== id));
  });
  return { plain: r.json.plain, id, environment, display: r.json.token?.display };
}

export async function ingest(c, key, signal, body, { gzip = false, contentType } = {}) {
  const ct = contentType || (signal === 'events' ? 'application/x-ndjson' : 'application/json');
  const res = await fetch(`${c.ingest}/v1/${signal}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key.plain || key}`, 'content-type': ct, ...(gzip ? { 'content-encoding': 'gzip' } : {}) },
    body: gzip ? gzipSync(body) : body,
  });
  return { status: res.status, text: await res.text() };
}

// --- OTLP/JSON builders ------------------------------------------------------------
export const nowNs = () => BigInt(Date.now()) * 1000000n;
export const agoNs = (ms) => String(nowNs() - BigInt(Math.round(ms)) * 1000000n);
export const hex = (n, len) => BigInt(n).toString(16).padStart(len, '0').slice(-len);
export const randHex = (len) => Array.from({ length: len }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
export const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([key, v]) => ({
  key,
  value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: v } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) },
}));

// spans: [{ traceId, spanId, parentSpanId, name, kind, startMs (ago), durMs, error, attrs, events }]
export function otlpTraces(resource, spans) {
  return JSON.stringify({ resourceSpans: [{ resource: { attributes: attrs(resource) }, scopeSpans: [{ scope: { name: 'nochaos-e2e' }, spans: spans.map((s) => ({
    traceId: s.traceId, spanId: s.spanId, ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}), name: s.name, kind: s.kind ?? 2,
    startTimeUnixNano: agoNs(s.startMs), endTimeUnixNano: agoNs(s.startMs - s.durMs),
    status: { code: s.error ? 2 : 1, ...(s.error && typeof s.error === 'string' ? { message: s.error } : {}) },
    attributes: attrs(s.attrs || {}),
    events: (s.events || []).map((e) => ({ timeUnixNano: agoNs(s.startMs - s.durMs / 2), name: e.name, attributes: attrs(e.attrs || {}) })),
  })) }] }] });
}

// records: [{ body, severity: 'INFO'|'WARN'|'ERROR'..., agoMs, attrs, traceId, spanId }]
const SEV = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 };
export function otlpLogs(resource, records) {
  return JSON.stringify({ resourceLogs: [{ resource: { attributes: attrs(resource) }, scopeLogs: [{ scope: { name: 'nochaos-e2e' }, logRecords: records.map((r, i) => ({
    timeUnixNano: agoNs(r.agoMs ?? 1000 + i), observedTimeUnixNano: agoNs(r.agoMs ?? 1000 + i),
    severityNumber: SEV[r.severity || 'INFO'], severityText: r.severity || 'INFO', body: { stringValue: r.body },
    attributes: attrs(r.attrs || {}), ...(r.traceId ? { traceId: r.traceId, spanId: r.spanId } : {}),
  })) }] }] });
}

// metrics: [{ name, unit, type: 'gauge'|'sum'|'histogram', monotonic, points: [{ agoMs, value, attrs, (histogram) count,sum,bounds,buckets }] }]
export function otlpMetrics(resource, metrics) {
  const point = (m, p) => {
    const base = { timeUnixNano: agoNs(p.agoMs ?? 0), startTimeUnixNano: agoNs((p.agoMs ?? 0) + 600000), attributes: attrs(p.attrs || {}) };
    if (m.type === 'histogram') return { ...base, count: String(p.count), sum: p.sum, explicitBounds: p.bounds, bucketCounts: p.buckets.map(String) };
    return { ...base, ...(Number.isInteger(p.value) && m.int ? { asInt: String(p.value) } : { asDouble: p.value }) };
  };
  return JSON.stringify({ resourceMetrics: [{ resource: { attributes: attrs(resource) }, scopeMetrics: [{ scope: { name: 'nochaos-e2e' }, metrics: metrics.map((m) => ({
    name: m.name, unit: m.unit || '', description: m.description || '',
    ...(m.type === 'sum' ? { sum: { aggregationTemporality: 2, isMonotonic: m.monotonic !== false, dataPoints: m.points.map((p) => point(m, p)) } }
      : m.type === 'histogram' ? { histogram: { aggregationTemporality: 2, dataPoints: m.points.map((p) => point(m, p)) } }
        : { gauge: { dataPoints: m.points.map((p) => point(m, p)) } }),
  })) }] }] });
}

export const ndjson = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

// Waits on a polled API value and checks it; returns the last poll.
export async function expectEventually(suite, name, fn, test, opts) {
  const last = await until(async () => { const v = await fn(); return { done: test(v), v }; }, opts);
  return { ok: !!last.done, v: last.v, last };
}
