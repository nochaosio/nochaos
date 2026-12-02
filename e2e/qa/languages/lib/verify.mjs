// Checks, through the platform API, what a test app sent and takes the
// cropped screenshots (service row, trace detail, error group, trace logs).
// Writes <dir>/result.json.
//
//   node lib/verify.mjs --service ql-python-auto-x1 --lang python --method auto \
//        --requests 20 --errors 5 --dir python/results/auto [--no-logs] [--no-metrics] [--no-shots]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sleep, until } from '../../../lib/oop.mjs';
import { ENV, login } from './session.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(`--${k}`);
const svc = opt('service');
const N = Number(opt('requests', '20'));
const E = Number(opt('errors', '5'));
const total = N + E;
const dir = resolve(opt('dir', '.'));
const env = opt('env', ENV);
const wantLogs = !flag('no-logs');
const wantMetrics = !flag('no-metrics');
const timeout = Number(opt('timeout', '240')) * 1000;
const RANGE = opt('range', '15m'); // late re-verification: --range 1h
mkdirSync(dir, { recursive: true });

const c = await login();
const q = (p) => `${p}${p.includes('?') ? '&' : '?'}env=${encodeURIComponent(env)}`;
const R = { service: svc, lang: opt('lang'), method: opt('method'), environment: env, sent: { requests_ok: N, requests_error: E, total, log_lines: total }, at: new Date().toISOString(), checks: {}, observed: {} };
const check = (name, ok, detail) => { R.checks[name] = { ok: !!ok, detail }; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`); return ok; };

// --- RED (SERVER spans) -------------------------------------------------------
const red = await until(async () => {
  const r = await c.get(q(`/api/red/services?range=${RANGE}`));
  const row = (r.json?.services || []).find((x) => x.service === svc);
  return { done: row && row.requests >= total && row.errors >= E, row };
}, { timeout, every: 5000 });
R.observed.red = red.row ? { requests: red.row.requests, errors: red.row.errors, error_rate: red.row.error_rate, p50_ms: red.row.p50_ms, p95_ms: red.row.p95_ms } : null;
check('APM: requests (SERVER spans) = sent', red.row?.requests === total, `${red.row?.requests ?? 0} of ${total}`);
check('APM: errors = sent', red.row?.errors === E, `${red.row?.errors ?? 0} of ${E}`);

// --- traces ---------------------------------------------------------------------
const ts = await until(async () => {
  const r = await c.get(q(`/api/traces/search?service=${encodeURIComponent(svc)}&range=${RANGE}&limit=200`));
  return { done: (r.json || []).length >= total, list: r.json || [] };
}, { timeout: 60000, every: 5000 });
const errAll = [].concat((await c.get(q(`/api/traces/search?service=${encodeURIComponent(svc)}&range=${RANGE}&limit=200&errors=true`))).json || []).filter((t) => t && t.trace_id);
const errT = errAll.filter((t) => /\/error/.test(t.operation || ''));
const errOther = errAll.filter((t) => !errT.includes(t));
const reqT = ts.list.filter((t) => /\/(work|error)/.test(t.operation || ''));
R.observed.traces = { found: ts.list.length, request_traces: reqT.length, other_traces: [...new Set(ts.list.filter((t) => !reqT.includes(t)).map((t) => t.operation))], with_errors: errT.length, spans_per_trace: [...new Set(ts.list.map((t) => t.spans))].sort(), services_in_traces: [...new Set(ts.list.flatMap((t) => Object.keys(t.services || {})))] };
check('Traces: search finds all', reqT.length === total, `${reqT.length} of ${total} (GET /work|/error)${ts.list.length !== reqT.length ? `; +${ts.list.length - reqT.length} trace(s) outside the requests: ${R.observed.traces.other_traces.join(', ')}` : ''}`);
check('Traces: error filter', errT.length === E, `${errT.length} of ${E} (GET /error)${errOther.length ? `; +${errOther.length} trace(s) with an error in another operation: ${[...new Set(errOther.map((t) => t.operation))].join(', ')}` : ''}`);
const okTrace = ts.list.find((t) => !t.errors && /work/.test(t.operation || '')) || ts.list.find((t) => !t.errors);
const badTrace = errT[0];
let detail = null;
if (okTrace) {
  const d = await c.get(`/api/traces/${okTrace.trace_id}`);
  const spans = d.json?.trace?.spans || [];
  const kind = (s) => (s.tags || []).find((t) => t.key === 'span.kind')?.value;
  detail = spans.map((s) => ({ op: s.operationName, kind: kind(s), service: d.json.trace.processes?.[s.processID]?.serviceName }));
  R.observed.trace_detail = { trace_id: okTrace.trace_id, spans: detail };
  check('Trace /work: SERVER span + downstream call (CLIENT)', detail.some((s) => s.kind === 'server') && detail.some((s) => s.kind === 'client'), detail.map((s) => `${s.kind}:${s.op}`).join(', '));
}

// --- errors (groups) ------------------------------------------------------------
const eg = await until(async () => {
  const r = await c.get(q('/api/errors?range=1h'));
  const gs = (r.json?.groups || r.json || []).filter?.((x) => x.service === svc) || [];
  return { done: gs.some((g) => (flag('no-exception') ? /\/error/.test(g.operation || '') : /qa boom/.test(g.message || '')) && g.in_range >= E), gs };
}, { timeout: 90000, every: 5000 });
R.observed.error_groups = (eg.gs || []).map((g) => ({ type: g.type, message: g.message?.slice(0, 160), operation: g.operation, in_range: g.in_range, fingerprint: g.fingerprint }));
const reqGroups = R.observed.error_groups.filter((g) => /\/error/.test(g.operation || '') || /qa boom/.test(g.message || ''));
// --no-exception (eBPF): there is no exception event, the group comes from the operation's HTTP 500 status.
const real = flag('no-exception') ? reqGroups : R.observed.error_groups.filter((g) => /qa boom/.test(g.message || ''));
check('Errors: exception group with the occurrences', real.length === 1 && real[0].in_range === E, R.observed.error_groups.map((g) => `${g.type} "${g.message}" x${g.in_range}`).join(', ') || 'no group');
check('Errors: a single group per failure (no duplicate)', reqGroups.length === 1, `${reqGroups.length} group(s) for GET /error${R.observed.error_groups.length > reqGroups.length ? `; +${R.observed.error_groups.length - reqGroups.length} group(s) from other app operations` : ''}`);

// --- metrics ------------------------------------------------------------------------
if (wantMetrics) {
  const m = await until(async () => {
    const r = await c.promql(`count by (__name__) (last_over_time({service_name="${svc}"}[${RANGE}]))`);
    return { done: r.length > 0, names: r.map((x) => x.metric.__name__).sort() };
  }, { timeout: 150000, every: 10000 });
  R.observed.metrics = m.names || [];
  check("Metrics: series with the service's service_name", (m.names || []).length > 0, (m.names || []).slice(0, 8).join(', '));
} else R.checks["Metrics: series with the service's service_name"] = { ok: null, detail: 'does not apply to the method' };

// --- logs ------------------------------------------------------------------------------
if (wantLogs) {
  const l = await until(async () => {
    const rows = await c.logsql(`_time:30m service.name:="${svc}" "qa-work"`, 2000);
    return { done: rows.length >= total, rows };
  }, { timeout: 120000, every: 5000 });
  const rows = l.rows || [];
  const withTrace = rows.filter((r) => r.trace_id && !/^0+$/.test(r.trace_id));
  const withSpan = rows.filter((r) => r.span_id && !/^0+$/.test(r.span_id));
  R.observed.logs = { lines: rows.length, with_trace_id: withTrace.length, with_span_id: withSpan.length, severities: [...new Set(rows.map((r) => r.severity_text || r.level || r['severity'] || '?'))], sample: rows[0] ? Object.fromEntries(Object.entries(rows[0]).filter(([k]) => ['_msg', 'trace_id', 'span_id', 'severity_text', 'level', 'service.name'].includes(k))) : null };
  check('Logs: "qa-work" lines = requests', rows.length === total, `${rows.length} of ${total}`);
  const corr = withTrace.length === rows.length && rows.length > 0;
  check('Logs: trace_id/span_id on every line', corr && withSpan.length === rows.length, `${withTrace.length}/${rows.length} with trace_id, ${withSpan.length} with span_id`);
  const ex = withTrace.find((r) => /qa-work ok/.test(r._msg)) || withTrace[0];
  if (ex) {
    const t = await c.get(`/api/traces/${ex.trace_id}`);
    check('Logs→Trace: the log trace_id opens the trace', t.status === 200 && (t.json?.trace?.spans || []).length > 0, `${ex.trace_id} HTTP ${t.status}`);
    R.observed.log_trace_example = ex.trace_id;
  }
} else R.checks['Logs: "qa-work" lines = requests'] = { ok: null, detail: 'does not apply to the method' };

// --- cropped screenshots --------------------------------------------------------------------
if (!flag('no-shots')) {
  const { crop } = await import('../../lib/shot.mjs');
  const { browser, goto } = await import('../../../lib/ui.mjs');
  const stub = { cleanups: [], onCleanup(fn) { this.cleanups.push(fn); } };
  const { page } = await browser(stub, c);
  const shots = [];
  const go = async (path, waitText) => {
    await goto(page, `${(await import('../../../lib/oop.mjs')).CFG.url}${path}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
    if (waitText) await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 30000 }, waitText).catch(() => {});
    await sleep(1500);
  };
  try {
    await go(q(`/services?range=${RANGE}`), svc);
    if (await crop(page, join(dir, '01-service-apm.png'), { text: svc, container: 'tr' })) shots.push('01-service-apm.png');
    if (okTrace) {
      await go(q(`/traces/${okTrace.trace_id}?range=${RANGE}`), 'Waterfall');
      if (await crop(page, join(dir, '02-trace-work.png'), { text: 'Waterfall', container: '.card', maxHeight: 700 })) shots.push('02-trace-work.png');
    }
    const fp = (R.observed.error_groups.find((g) => /qa boom/.test(g.message || '')) || R.observed.error_groups[0])?.fingerprint;
    if (fp) {
      await go(q(`/errors/${fp}?range=1h`), svc);
      if (await crop(page, join(dir, '03-error-group.png'), { selector: '#main', maxHeight: 650 })) shots.push('03-error-group.png');
    } else if (badTrace) {
      await go(q(`/traces/${badTrace.trace_id}?range=${RANGE}`), 'Waterfall');
      if (await crop(page, join(dir, '03-trace-error.png'), { text: 'Waterfall', container: '.card', maxHeight: 700 })) shots.push('03-trace-error.png');
    }
    if (wantLogs && R.observed.log_trace_example) {
      await go(q(`/logs?q=${encodeURIComponent(`trace_id:="${R.observed.log_trace_example}"`)}`));
      await sleep(6000);
      // Embedded Grafana: scroll the logs panel to the top of the iframe and crop the iframe.
      const fr = await page.$('iframe');
      const f = fr && await fr.contentFrame();
      if (f) {
        await f.waitForFunction(() => /lines? displayed/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
        await f.evaluate(() => {
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
          while ((n = w.nextNode())) if (/lines? displayed/.test(n.textContent)) { n.parentElement.scrollIntoView({ block: 'start' }); break; }
        });
        await sleep(1000);
        const box = await fr.boundingBox();
        await page.screenshot({ path: join(dir, '04-trace-logs.png'), clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 520) } });
        shots.push('04-trace-logs.png');
      }
    }
  } catch (e) { console.log('screenshots:', e.message); }
  R.shots = shots;
  for (const fn of stub.cleanups) await fn();
}

const v = (k) => R.checks[k]?.ok;
R.verdict = {
  traces: v('APM: requests (SERVER spans) = sent') && v('Traces: search finds all') && v('Traces: error filter') ? 'PASS' : 'FAIL',
  metrics: wantMetrics ? (v("Metrics: series with the service's service_name") ? 'PASS' : 'FAIL') : 'N/A',
  logs: wantLogs ? (v('Logs: "qa-work" lines = requests') ? 'PASS' : 'FAIL') : 'N/A',
  log_trace_correlation: wantLogs ? (v('Logs: trace_id/span_id on every line') ? 'PASS' : 'FAIL') : 'N/A',
  error_group: v('Errors: exception group with the occurrences') ? (v('Errors: a single group per failure (no duplicate)') ? 'PASS' : 'PASSED WITH NOTES') : 'FAIL',
};
writeFileSync(join(dir, 'result.json'), JSON.stringify(R, null, 2));
console.log(JSON.stringify(R.verdict));
