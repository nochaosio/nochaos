// Correlation between logs, traces and metrics (qa/correlation/README.md).
//
//   OOP_URL=http://localhost:18080 OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
//     OUT_DIR=qa/correlation/results/local node qa/correlation/test.mjs
//   OUT_DIR=qa/correlation/results/production node qa/correlation/test.mjs     (e2e-tests account)
//
// One checkout trace crosses web -> api -> worker. Its log lines are written
// the four ways applications do it (OTLP LogRecord ids, logback-style
// traceId/spanId attributes, an upper-case trace_id attribute, and lines with
// no id at all), plus one line 10 minutes away from the trace. 80 baseline
// requests give the api endpoint a latency distribution so the trace's slow
// span can be placed in it.
import { join } from 'node:path';
import { CFG, Suite, apiKey, ingest, otlpLogs, otlpTraces, randHex, signIn, sleep, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';
import { crop } from '../lib/shot.mjs';

await new Suite('correlation').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const run = CFG.runId;
  const svc = { web: `corr-${run}-web`, api: `corr-${run}-api`, worker: `corr-${run}-worker` };
  const res = (name) => ({ 'service.name': name, 'service.version': '1.0.0' });
  // One time base for every span and log line: each request is built later
  // than the previous one (~100 ms per round trip in production), so "ms
  // ago" values are shifted by the time elapsed since the base.
  const base = Date.now();
  const shift = (list, key) => list.map((x) => ({ ...x, [key]: x[key] + (Date.now() - base) }));

  // --- the trace ------------------------------------------------------------------
  const T = randHex(32);
  const sp = { web: randHex(16), webClient: randHex(16), api: randHex(16), apiProducer: randHex(16), worker: randHex(16) };
  const t0 = 120000; // started 2 minutes ago
  const spans = {
    [svc.web]: [
      { traceId: T, spanId: sp.web, name: 'GET /checkout', kind: 2, startMs: t0, durMs: 900, attrs: { 'http.request.method': 'GET', 'http.route': '/checkout', 'http.response.status_code': 500 }, error: 'upstream failed' },
      { traceId: T, spanId: sp.webClient, parentSpanId: sp.web, name: 'POST /pay', kind: 3, startMs: t0 - 20, durMs: 860, attrs: { 'http.request.method': 'POST', 'server.address': svc.api } },
    ],
    [svc.api]: [
      { traceId: T, spanId: sp.api, parentSpanId: sp.webClient, name: 'POST /pay', kind: 2, startMs: t0 - 30, durMs: 850, attrs: { 'http.request.method': 'POST', 'http.route': '/pay', 'http.response.status_code': 502 }, error: 'card declined' },
      { traceId: T, spanId: sp.apiProducer, parentSpanId: sp.api, name: 'payments publish', kind: 4, startMs: t0 - 40, durMs: 5 },
    ],
    [svc.worker]: [
      { traceId: T, spanId: sp.worker, parentSpanId: sp.apiProducer, name: 'payments process', kind: 5, startMs: t0 - 60, durMs: 300 },
    ],
  };
  // Baseline: 80 POST /pay on api in the last 6 minutes, 20 to 99 ms, so the
  // trace's 850 ms span is above p99.
  const baseline = [];
  for (let i = 0; i < 80; i++) {
    baseline.push({ traceId: randHex(32), spanId: randHex(16), name: 'POST /pay', kind: 2, startMs: 360000 - i * 4000, durMs: 20 + i, attrs: { 'http.request.method': 'POST', 'http.route': '/pay', 'http.response.status_code': 200 } });
  }
  const sentAt = base;
  const st = [];
  for (const [name, list] of Object.entries(spans)) st.push((await ingest(c, key, 'traces', otlpTraces(res(name), shift(list, 'startMs')))).status);
  st.push((await ingest(c, key, 'traces', otlpTraces(res(svc.api), shift(baseline, 'startMs')))).status);
  s.check('C0 ingest: trace (5 spans, 3 services) + 80 baseline requests', st.every((x) => x === 200), st.join(','));

  // --- the logs, the four ways applications write them ----------------------------
  const L = [];
  const send = async (name, records) => L.push((await ingest(c, key, 'logs', otlpLogs(res(name), shift(records, 'agoMs')))).status);
  // C1: OTLP LogRecord trace_id/span_id (SDK log bridge).
  await send(svc.api, [
    { body: `charging card for order ${run}`, severity: 'INFO', agoMs: t0 - 35, traceId: T, spanId: sp.api, attrs: { 'order.id': run } },
    { body: 'issuer answered 05 do not honor', severity: 'WARN', agoMs: t0 - 400, traceId: T, spanId: sp.api },
    { body: 'card declined, answering 502', severity: 'ERROR', agoMs: t0 - 870, traceId: T, spanId: sp.api },
  ]);
  // C2: logback/log4j MDC style: traceId/spanId attributes, no OTLP ids.
  await send(svc.web, [
    { body: 'GET /checkout started', severity: 'INFO', agoMs: t0 - 1, attrs: { traceId: T, spanId: sp.web } },
    { body: 'payment failed, rendering error page', severity: 'ERROR', agoMs: t0 - 895, attrs: { traceId: T, spanId: sp.web } },
  ]);
  // C3: trace_id attribute in upper case (some loggers), span id in span.id.
  await send(svc.worker, [{ body: 'refund queued', severity: 'INFO', agoMs: t0 - 200, attrs: { trace_id: T.toUpperCase(), 'span.id': sp.worker } }]);
  // C4: lines with no trace id at all (coverage must show them).
  await send(svc.web, [1, 2, 3, 4].map((i) => ({ body: `cache warmup ${i}`, severity: 'INFO', agoMs: 60000 + i })));
  // C5: the trace id on a line 10 minutes before the trace: out of its window.
  await send(svc.api, [{ body: 'stale line from another request', severity: 'INFO', agoMs: t0 + 600000, traceId: T, spanId: sp.api }]);
  s.check('C0 ingest: 11 log lines', L.every((x) => x === 200), L.join(','));

  // --- trace -> logs ----------------------------------------------------------------
  const tr = await until(async () => {
    const r = await c.get(`/api/traces/${T}`);
    return { done: r.status === 200 && r.json?.summary?.spans === 5, r };
  });
  s.check('C0 trace is queryable with its 5 spans', tr.done, `HTTP ${tr.r?.status} spans=${tr.r?.json?.summary?.spans}`);
  const tl = await until(async () => {
    const r = await c.get(`/api/traces/${T}/logs`);
    return { done: r.json?.logs?.length >= 6, r };
  });
  const logs = tl.r?.json || {};
  const msgs = (logs.logs || []).map((l) => l.message);
  s.check('C1 trace logs: OTLP LogRecord ids (3 lines of api)', ['charging card for order', 'issuer answered', 'card declined, answering'].every((m) => msgs.some((x) => x.startsWith(m))), msgs.join(' | '));
  s.check('C2 trace logs: traceId/spanId attributes (2 lines of web)', msgs.includes('GET /checkout started') && msgs.includes('payment failed, rendering error page'), '');
  s.check('C3 trace logs: upper-case trace_id attribute (worker)', msgs.includes('refund queued'), '');
  s.check('C5 a line 10 min away from the trace is left out', !msgs.includes('stale line from another request'), '');
  s.check('trace logs: exactly 6 lines, oldest first', msgs.length === 6 && msgs[0] === 'GET /checkout started' && msgs[5] === 'payment failed, rendering error page', msgs.join(' | '));
  s.check('trace logs: lines per span (api 3, web 2, worker 1)', logs.by_span?.[sp.api] === 3 && logs.by_span?.[sp.web] === 2 && logs.by_span?.[sp.worker] === 1, JSON.stringify(logs.by_span));
  const err = (logs.logs || []).find((l) => l.message.startsWith('card declined'));
  s.check('trace logs: severity, service and attributes normalised', err?.severity === 'ERROR' && err?.service === svc.api && (logs.logs || []).find((l) => l.fields?.['order.id'] === run), JSON.stringify(err));
  s.check('trace logs: no internal field (tenant.id) leaks', !(logs.logs || []).some((l) => l.fields && 'tenant.id' in l.fields), '');

  // --- logs -> traces (service logs) -------------------------------------------------
  const sl = await c.get(`/api/red/services/${svc.web}/logs?range=15m`);
  const web = sl.json || {};
  s.check('C4 service logs: 6 web lines, 2 with a trace (coverage 33%)', web.total === 6 && web.with_trace === 2 && Math.abs(web.trace_coverage - 0.333) < 0.01, `total=${web.total} with_trace=${web.with_trace} coverage=${web.trace_coverage}`);
  s.check('service logs: newest first, trace link on traced lines', web.logs?.[0]?.message?.startsWith('cache warmup') && web.logs.filter((l) => l.trace_id === T).length === 2, (web.logs || []).map((l) => `${l.message}:${l.trace_id ? 'T' : '-'}`).join(' | '));
  const only = await c.get(`/api/red/services/${svc.web}/logs?range=15m&traced=true`);
  s.check('service logs: "only lines with a trace" filter', only.json?.logs?.length === 2, `${only.json?.logs?.length}`);
  const errs = await c.get(`/api/red/services/${svc.api}/logs?range=1h&severity=error`);
  s.check('service logs: severity filter', errs.json?.logs?.length === 1 && errs.json.logs[0].message.startsWith('card declined'), (errs.json?.logs || []).map((l) => l.message).join(' | '));
  const apiCov = await c.get(`/api/red/services/${svc.api}/logs?range=1h`);
  s.check('service logs: api coverage 100%', apiCov.json?.trace_coverage === 1, `${apiCov.json?.with_trace}/${apiCov.json?.total}`);

  // --- trace -> metrics --------------------------------------------------------------
  const tm = await until(async () => {
    const r = await c.get(`/api/traces/${T}/metrics`);
    const a = r.json?.services?.find((x) => x.service === svc.api);
    const op = a?.operations?.find((o) => o.endpoint === 'POST /pay');
    // The newest ~30 s of samples are not visible to queries yet (VictoriaMetrics).
    return { done: op?.p99_ms > 0 && (a?.series?.rps?.points || []).some((p) => p[1] > 0), r, a, op };
  }, { timeout: 300000, every: 10000 });
  const names = (tm.r?.json?.services || []).map((x) => x.service).sort();
  s.check('C6 trace metrics: the 3 services with server/consumer spans', names.join() === [svc.api, svc.web, svc.worker].sort().join(), names.join());
  s.check('C6 trace metrics: api POST /pay has RED numbers at that moment', tm.done, JSON.stringify(tm.op));
  s.check('C6 the 850 ms span is above p99 of POST /pay', tm.op?.span_ms === 850 && tm.op?.percentile === '>p99', `span ${tm.op?.span_ms} ms, p50 ${tm.op?.p50_ms} p95 ${tm.op?.p95_ms} p99 ${tm.op?.p99_ms}, band ${tm.op?.percentile}`);
  s.check('C6 the client and producer spans are not endpoints', !(tm.a?.operations || []).some((o) => o.endpoint === 'payments publish'), '');
  s.check('C6 RED series around the trace', (tm.a?.series?.rps?.points || []).some((p) => p[1] > 0), `${tm.a?.series?.rps?.points?.length} points`);

  // --- metrics -> traces (search window) ---------------------------------------------
  const at = Math.floor((sentAt - t0) / 1000);
  const inWin = await c.get(`/api/traces/search?service=${svc.web}&range=15m&start=${at - 60}&end=${at + 60}`);
  const before = await c.get(`/api/traces/search?service=${svc.web}&range=15m&start=${at - 600}&end=${at - 300}`);
  s.check('C7 search window holds the trace', (inWin.json || []).some((r) => r.trace_id === T), `${inWin.status} ${(inWin.json || []).length} traces`);
  s.check('C7 an earlier window does not', before.status === 200 && !(before.json || []).some((r) => r.trace_id === T), `${before.status} ${(before.json || []).length} traces`);
  const bad = await c.get(`/api/traces/search?service=${svc.web}&start=200&end=100`);
  s.check('C7 inverted window answers 400', bad.status === 400, `HTTP ${bad.status}`);

  // --- guard rails -------------------------------------------------------------------
  const badId = await c.get('/api/traces/zz-not-a-trace-zz/logs');
  s.check('C9 invalid trace id answers 400', badId.status === 400, `HTTP ${badId.status}`);
  const missing = await c.get(`/api/traces/${randHex(32)}/metrics`);
  s.check('C9 unknown trace answers 404', missing.status === 404, `HTTP ${missing.status}`);
  const anon = await fetch(`${CFG.url}/api/traces/${T}/logs`);
  s.check('C9 without a session: 401', anon.status === 401, `HTTP ${anon.status}`);
  if (process.env.OTHER_LOGIN) {
    const o = new (c.constructor)('other');
    await o.post('/api/auth/login', { login: process.env.OTHER_LOGIN, password: process.env.OTHER_PASSWORD });
    const x = await o.get(`/api/traces/${T}/logs`);
    s.check('C9 another account cannot see the trace or its logs', x.status === 404, `HTTP ${x.status}`);
  }
  const ds = await c.get('/grafana/api/datasources/uid/logs');
  const df = ds.json?.jsonData?.derivedFields || [];
  s.check('C10 Grafana log explorer links trace ids to the portal', df.some((f) => f.url === '/traces/${__value.raw}' && f.matcherRegex === 'trace_id') && df.some((f) => f.matcherRegex === 'traceId'), JSON.stringify(df.map((f) => f.name)));

  // --- UI ------------------------------------------------------------------------------
  const { page, visit } = await browser(s, c);
  const shot = async (name, opts) => {
    const file = join(s.dir, name);
    if (await crop(page, file, opts)) s.shots.push(file);
  };
  await visit(`/traces/${T}?view=logs`, { expect: ['card declined, answering 502', 'refund queued'], shot: false, label: 'UI trace logs tab' });
  await shot('01-trace-logs-tab.png', { selector: '#main .card:has(table)' });
  await page.evaluate((id) => [...document.querySelectorAll('button')].find((b) => b.title === id)?.click(), sp.api);
  await sleep(800);
  const sel = await page.evaluate(() => document.querySelector('aside.card')?.innerText || '');
  s.check('UI a log line opens its span in the waterfall', sel.includes('POST /pay') && sel.includes('3 log lines from this span'), sel.slice(0, 120).replace(/\n/g, ' '));
  await shot('02-span-panel-logs-button.png', { selector: 'aside.card', maxHeight: 360 });
  await visit(`/traces/${T}?view=metrics`, { expect: ['>p99', 'Traces around this moment'], shot: false, label: 'UI trace metrics tab' });
  await shot('03-trace-metrics-api.png', { text: '>p99', container: '.card' });
  await visit(`/services/${svc.web}?tab=logs&range=15m`, { expect: ['carry a trace id', 'cache warmup 4'], shot: false, label: 'UI service logs tab' });
  await shot('04-service-logs-coverage.png', { selector: '[data-testid="trace-coverage"]', container: null, pad: 14 });
  await shot('05-service-logs-rows.png', { text: 'Newest log lines' });
  await page.evaluate((t) => [...document.querySelectorAll('a')].find((a) => a.getAttribute('href') === `/traces/${t}`)?.click(), T);
  await page.waitForFunction((t) => location.pathname === `/traces/${t}`, { timeout: 10000 }, T).catch(() => {});
  s.check('UI log line -> its trace', new URL(page.url()).pathname === `/traces/${T}`, page.url());
  await visit(`/services/${svc.api}?range=15m`, { expect: ['click for traces'], shot: false, label: 'UI service overview' });
  const box = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((x) => x.innerText.startsWith('Requests'));
    const r = card?.querySelector('.u-over')?.getBoundingClientRect();
    return r && { x: r.x + r.width * 0.9, y: r.y + r.height / 2 };
  });
  if (box) {
    await page.mouse.move(box.x, box.y);
    await sleep(300);
    await page.mouse.click(box.x, box.y);
    await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'traces', { timeout: 10000 }).catch(() => {});
    await sleep(2500);
  }
  const u = new URL(page.url());
  s.check('C8 click on the requests chart opens the traces of that moment', u.searchParams.get('tab') === 'traces' && u.searchParams.get('start') && u.searchParams.get('end'), u.search);
  await shot('06-chart-click-trace-window.png', { text: 'Min duration', container: '.card' });
});
