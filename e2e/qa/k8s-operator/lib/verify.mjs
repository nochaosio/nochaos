// Checks through the API what the kind cluster sent (environment qa-k8sop) and takes
// the cropped screenshots. Writes results/result.json.
//   node lib/verify.mjs [--no-shots]
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, sleep, until } from '../../../lib/oop.mjs';
import { login } from './session.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(HERE, 'results');
const ENV = process.env.QA_ENV || 'qa-k8sop';
const CLUSTER = process.env.KIND_NAME || 'qa-operator';
const CHECKOUT = 60, FAIL = 6;
// expected SERVER spans and errors per service
const EXPECT = {
  frontend: { requests: CHECKOUT + FAIL, errors: FAIL, how: 'Node.js (inject-nodejs)' },
  inventory: { requests: CHECKOUT, errors: 0, how: 'Python Flask (inject-python)' },
  petclinic: { requests: CHECKOUT + FAIL, errors: FAIL, how: 'Java Spring PetClinic (inject-java)' },
  aspnetapp: { requests: CHECKOUT, errors: 0, how: '.NET aspnetapp (inject-dotnet)' },
  pricing: { requests: CHECKOUT, errors: 0, how: 'Go eBPF (inject-go)' },
};
const EDGES = [['frontend', 'inventory', CHECKOUT, 0], ['frontend', 'petclinic', CHECKOUT + FAIL, FAIL], ['frontend', 'aspnetapp', CHECKOUT, 0], ['frontend', 'pricing', CHECKOUT, 0]];
const LOGS = { frontend: 'qa-op checkout', inventory: 'qa-op stock checked', pricing: 'qa-op price' };

const c = await login();
const q = (p) => `${p}${p.includes('?') ? '&' : '?'}env=${ENV}`;
const R = { environment: ENV, cluster: CLUSTER, at: new Date().toISOString(), sent: { checkout: CHECKOUT, fail: FAIL }, checks: {}, observed: {} };
const check = (n, ok, d) => { R.checks[n] = { ok: !!ok, detail: d }; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}  ${d ?? ''}`); };

// RED per service
const red = await until(async () => {
  const rr = await c.get(q('/api/red/services?range=15m'));
  if (rr.status !== 200) console.log('red:', rr.status, rr.text.slice(0, 120));
  const s = rr.json?.services || [];
  return { done: Object.entries(EXPECT).every(([k, e]) => (s.find((x) => x.service === k)?.requests || 0) >= e.requests), s };
}, { timeout: 240000, every: 10000 });
R.observed.services = {};
for (const [svc, e] of Object.entries(EXPECT)) {
  const row = (red.s || []).find((x) => x.service === svc);
  R.observed.services[svc] = row ? { requests: row.requests, errors: row.errors, p95_ms: row.p95_ms, environment: row.environment } : null;
  check(`APM ${svc} (${e.how}): ${e.requests} req / ${e.errors} errors`, row?.requests === e.requests && row?.errors === e.errors, row ? `${row.requests} req, ${row.errors} errors` : 'missing');
}

// Trace that crosses services
const tsr = await c.get(q("/api/traces/search?service=frontend&range=15m&limit=200")); const ts = Array.isArray(tsr.json) ? tsr.json : []; if (!Array.isArray(tsr.json)) console.log("traces search:", tsr.status, tsr.text.slice(0, 160));
const full = ts.find((t) => Object.keys(t.services || {}).length >= 5) || ts.sort((a, b) => Object.keys(b.services || {}).length - Object.keys(a.services || {}).length)[0];
R.observed.frontend_traces = ts.length;
R.observed.cross_trace = full ? { trace_id: full.trace_id, spans: full.spans, services: full.services } : null;
check('Trace /checkout crosses the 5 services (W3C via the Operator)', full && ['frontend', 'inventory', 'petclinic', 'aspnetapp', 'pricing'].every((s) => full.services?.[s]), full ? Object.keys(full.services).join(', ') : 'none');
check('Frontend traces: 66', ts.length === CHECKOUT + FAIL, `${ts.length}`);
if (full) {
  const d = await c.get(`/api/traces/${full.trace_id}`);
  const tags = JSON.stringify(d.json?.trace?.processes || {});
  check('k8s.* resources injected by the Operator', ['k8s.pod.name', 'k8s.namespace.name', 'k8s.deployment.name', 'k8s.node.name'].every((k) => tags.includes(k)), '');
}

// Service graph
const sg = await until(async () => {
  const r = await c.get(q('/api/servicegraph?range=15m'));
  const es = r.json?.edges || [];
  return { done: EDGES.every(([a, b, n]) => (es.find((x) => x.source === a && x.target === b)?.calls || 0) >= n), es };
}, { timeout: 180000, every: 10000 });
R.observed.edges = (sg.es || []).filter((e) => e.source === 'frontend').map((e) => ({ source: e.source, target: e.target, calls: e.calls, errors: e.errors }));
for (const [a, b, n, err] of EDGES) {
  const e = (sg.es || []).find((x) => x.source === a && x.target === b);
  check(`Service map: ${a} -> ${b} = ${n} calls, ${err} errors`, e?.calls === n && e?.errors === err, e ? `${e.calls} calls, ${e.errors} errors` : 'edge missing');
}

// Errors
const eg = (await c.get(q('/api/errors?range=1h'))).json;
R.observed.error_groups = (eg?.groups || eg || []).map?.((g) => ({ service: g.service, type: g.type, message: g.message?.slice(0, 120), in_range: g.in_range, fingerprint: g.fingerprint })) || [];
check('Errors: petclinic group (nonexistent pet) with 6 occurrences', R.observed.error_groups.some((g) => g.service === 'petclinic' && g.in_range === FAIL), R.observed.error_groups.map((g) => `${g.service}:${g.type} x${g.in_range}`).join(', '));

// Logs and correlation
R.observed.logs = {};
for (const svc of Object.keys(EXPECT)) {
  const rows = await c.logsql(`_time:15m service.name:="${svc}"`, 5000);
  const mark = LOGS[svc] ? rows.filter((r) => (r._msg || '').includes(LOGS[svc])) : [];
  const wt = rows.filter((r) => r.trace_id && !/^0+$/.test(r.trace_id));
  R.observed.logs[svc] = { total: rows.length, marker: LOGS[svc] || null, marker_lines: mark.length, with_trace_id: wt.length, sample: (wt[0] || rows[0])?._msg?.slice(0, 120) || null };
  console.log(`INFO  logs ${svc}: ${rows.length} lines, ${wt.length} with trace_id, marker ${mark.length}`);
}
check('Logs frontend (pino): 66 lines with trace_id', R.observed.logs.frontend.marker_lines === CHECKOUT + FAIL && R.observed.logs.frontend.with_trace_id >= CHECKOUT + FAIL, JSON.stringify(R.observed.logs.frontend));
check('Logs inventory (logging): 60 lines with trace_id', R.observed.logs.inventory.marker_lines === CHECKOUT && R.observed.logs.inventory.with_trace_id >= CHECKOUT, JSON.stringify(R.observed.logs.inventory));

// Kubernetes
const kd = await until(async () => {
  const j = (await c.get(q(`/api/infra/kubernetes?range=15m&cluster=${CLUSTER}`))).json || {};
  return { done: (j.nodes || []).length > 0 && (j.pods || []).some((p) => p.namespace === 'shop'), j };
}, { timeout: 180000, every: 10000 });
const j = kd.j || {};
const shopPods = (j.pods || []).filter((p) => p.namespace === 'shop');
R.observed.kubernetes = { clusters: j.clusters, summary: j.summary, node: (j.nodes || [])[0], shop_pods: shopPods.map((p) => ({ pod: p.pod, phase: p.phase, cpu: p.cpu, memory: p.memory })), shop_workloads: (j.workloads || []).filter((w) => w.namespace === 'shop').map((w) => `${w.kind}/${w.name} ${w.available}/${w.desired}`) };
check('Infra K8s: cluster qa-operator listed', (j.clusters || []).includes(CLUSTER), JSON.stringify(j.clusters));
check('Infra K8s: node ready with CPU/memory', j.nodes?.[0]?.ready === true && j.nodes[0].cpu > 0, JSON.stringify(j.nodes?.[0] || {}).slice(0, 160));
check('Infra K8s: pods of the shop namespace (5 apps + 2 collectors)', shopPods.filter((p) => p.phase === 'Running').length >= 7, shopPods.map((p) => `${p.pod.replace(/-[a-z0-9]{5,10}(-[a-z0-9]{5})?$/, '')}:${p.phase}`).join(' '));
check('Infra K8s: CPU/memory per pod (kubeletstats)', shopPods.some((p) => p.cpu > 0 && p.memory > 0), '');

// Screenshots
if (!process.argv.includes('--no-shots')) {
  const { crop } = await import('../../lib/shot.mjs');
  const { browser, goto } = await import('../../../lib/ui.mjs');
  const stub = { cleanups: [], onCleanup(fn) { this.cleanups.push(fn); } };
  const { page } = await browser(stub, c);
  const go = async (p, t) => { await goto(page, CFG.url + q(p), { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {}); if (t) await page.waitForFunction((x) => document.body.innerText.includes(x), { timeout: 30000 }, t).catch(() => {}); await sleep(2000); };
  const shots = [];
  const shot = async (f, o) => { if (await crop(page, join(OUT, f), o)) shots.push(f); };
  await go('/services?range=15m', 'petclinic');
  await shot('01-services.png', { selector: '.table-wrap', maxHeight: 600 });
  await go('/service-map?range=15m', 'frontend'); await sleep(3000);
  await shot('02-service-map.png', { selector: '#main', maxHeight: 750 });
  if (full) { await go(`/traces/${full.trace_id}`, 'Waterfall'); await shot('03-trace-across-services.png', { selector: '#main', maxHeight: 900 }); }
  const fp = R.observed.error_groups.find((g) => g.service === 'petclinic')?.fingerprint;
  if (fp) { await go(`/errors/${fp}?range=1h`, 'petclinic'); await shot('04-error-petclinic.png', { selector: '#main', maxHeight: 650 }); }
  await go(`/infrastructure/kubernetes?range=15m&cluster=${CLUSTER}`, 'shop'); await sleep(2000);
  await shot('05-infra-kubernetes.png', { selector: '#main', maxHeight: 900 });
  R.shots = shots;
  for (const fn of stub.cleanups) await fn();
}
writeFileSync(join(OUT, 'result.json'), JSON.stringify(R, null, 2));
const fails = Object.entries(R.checks).filter(([, v]) => !v.ok).map(([k]) => k);
console.log(`\n${Object.keys(R.checks).length - fails.length}/${Object.keys(R.checks).length} checks`);
