import { CFG, Suite, apiKey, ingest, otlpTraces, randHex, signIn, until } from '../../lib/oop.mjs';
import { buildRequests, requests } from '../../lib/traffic.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('apm').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const web = `apm-${CFG.runId}-web`;
  const api = `apm-${CFG.runId}-api`;
  const send = async (label, built) => {
    const st = [];
    for (const b of built.bodies) st.push((await ingest(c, key, 'traces', b)).status);
    s.check(`ingest ${label}`, st.every((x) => x === 200), st.join(','));
    return built;
  };

  // v1.0.0 a few minutes ago: 90 x /api/orders (4 failing with PaymentDeclined) + 30 x /api/users.
  // The deployment tracker only calls a new version a deployment after 100 spans of the service.
  const v1 = await send('v1.0.0 traffic', buildRequests({ caller: web, callee: api, version: '1.0.0', requests: [
    ...requests(90, { op: '/api/orders', errors: 4, errorType: 'PaymentDeclined', errorMessage: 'card declined by issuer', durMs: (i) => 20 + (i % 40), startAgoMs: 300000, spreadMs: 1000 }),
    ...requests(30, { op: '/api/users', durMs: 15, startAgoMs: 200000, spreadMs: 1000 }),
  ] }));
  // v2.0.0 now: a deployment of the api.
  const v2 = await send('v2.0.0 traffic (deployment)', buildRequests({ caller: web, callee: api, version: '2.0.0', requests: requests(20, { op: '/api/orders', durMs: 30, startAgoMs: 30000, spreadMs: 1000 }) }));

  // Retry storm in the previous full minute: 12 requests of web, each with 3
  // CLIENT attempts to api (2 failing, the last one succeeding).
  const minute = Date.now() - (Date.now() % 60000) - 60000;
  const ago = (t) => Date.now() - t;
  const webSpans = [];
  const apiSpans = [];
  for (let i = 0; i < 12; i++) {
    const traceId = randHex(32);
    const parent = randHex(16);
    const t0 = minute + 2000 + i * 4000;
    webSpans.push({ traceId, spanId: parent, name: 'POST /checkout', kind: 2, startMs: ago(t0), durMs: 900, attrs: { 'http.request.method': 'POST', 'http.route': '/checkout', 'http.response.status_code': 200 } });
    for (let a = 0; a < 3; a++) {
      const fail = a < 2;
      const cs = randHex(16);
      const st = t0 + 10 + a * 250;
      webSpans.push({ traceId, spanId: cs, parentSpanId: parent, name: 'POST /api/payments', kind: 3, startMs: ago(st), durMs: 200, error: fail,
        attrs: { 'http.request.method': 'POST', 'http.route': '/api/payments', 'http.response.status_code': fail ? 503 : 200, 'server.address': api, 'peer.service': api, 'http.request.resend_count': a } });
      apiSpans.push({ traceId, spanId: randHex(16), parentSpanId: cs, name: 'POST /api/payments', kind: 2, startMs: ago(st + 2), durMs: 190, error: fail ? 'upstream unavailable' : false,
        attrs: { 'http.request.method': 'POST', 'http.route': '/api/payments', 'http.response.status_code': fail ? 503 : 200 } });
    }
  }
  const res = (svc) => ({ 'service.name': svc, 'service.version': '2.0.0' });
  const sr = [(await ingest(c, key, 'traces', otlpTraces(res(web), webSpans))).status, (await ingest(c, key, 'traces', otlpTraces(res(api), apiSpans))).status];
  s.check('ingest retry storm', sr.every((x) => x === 200), sr.join(','));

  // --- services (RED) -------------------------------------------------------------
  const apiCalls = 90 + 30 + 20 + 36; // SERVER spans of api in the last 15 minutes
  const red = await until(async () => {
    const r = await c.get('/api/red/services?range=15m');
    const row = (r.json?.services || []).find((x) => x.service === api);
    return { done: row && Math.round(row.rps * 900) >= apiCalls, row, all: r.json?.services };
  });
  s.check('services: api calls over 15 min', red.row && Math.abs(red.row.rps * 900 - apiCalls) < 0.5, `${(red.row?.rps * 900)?.toFixed(2)} of ${apiCalls}`);
  s.check('services: api error rate', red.row && Math.abs(red.row.error_rate - 28 / apiCalls) < 0.005, `${red.row?.error_rate?.toFixed(4)} of ${(28 / apiCalls).toFixed(4)}`);
  s.check('services: percentiles ordered', red.row && red.row.p50_ms <= red.row.p95_ms && red.row.p95_ms <= red.row.p99_ms, `p50 ${red.row?.p50_ms} p95 ${red.row?.p95_ms} p99 ${red.row?.p99_ms}`);
  s.check('services: web is listed too (its own SERVER spans)', (red.all || []).some((x) => x.service === web));
  const det = await c.get(`/api/red/services/${encodeURIComponent(api)}?range=15m`);
  const eps = JSON.stringify(det.json || {});
  s.check('service detail: endpoints of api', det.status === 200 && eps.includes('/api/orders') && eps.includes('/api/users') && eps.includes('/api/payments'), `HTTP ${det.status}`);

  // --- traces -------------------------------------------------------------------------------
  const svcs = await c.get('/api/traces/services');
  s.check('traces: both services searchable', [web, api].every((x) => (svcs.json || []).includes(x)));
  const ops = await c.get(`/api/traces/operations?service=${encodeURIComponent(api)}`);
  s.check('traces: operations of api', ['GET /api/orders', 'GET /api/users', 'POST /api/payments'].every((o) => JSON.stringify(ops.json).includes(o)), JSON.stringify(ops.json).slice(0, 200));
  const ts = await until(async () => {
    const r = await c.get(`/api/traces/search?service=${encodeURIComponent(api)}&range=15m&limit=200`);
    return { done: Array.isArray(r.json) && r.json.length >= 152, list: r.json || [] };
  });
  s.check('traces: search finds every trace of api', ts.list.length === 152, `${ts.list.length} of 152`);
  const errOnly = await c.get(`/api/traces/search?service=${encodeURIComponent(api)}&range=15m&limit=200&errors=true`);
  s.check('traces: error filter', Array.isArray(errOnly.json) && errOnly.json.length > 0 && errOnly.json.every((t) => t.errors > 0) && errOnly.json.length === 16, `${errOnly.json?.length} of 16 traces`);
  const one = await c.get(`/api/traces/${v1.traceIds[0]}`);
  const spans = one.json?.trace?.spans || [];
  s.check('trace detail: web client, api server and db spans', one.status === 200 && spans.length === 3, `HTTP ${one.status} · ${spans.length} spans`);

  // --- service map / graph ----------------------------------------------------------------------
  const sm = await until(async () => {
    const r = await c.get('/api/servicemap?range=1h');
    return { done: JSON.stringify(r.json || {}).includes(api) && JSON.stringify(r.json).includes(web), r };
  });
  s.check('service map: web -> api edge', sm.done, JSON.stringify(sm.r?.json || {}).slice(0, 160));
  const sg = !CFG.stream ? {} : await until(async () => {
    const r = await c.get('/api/servicegraph?range=15m');
    const e = (r.json?.edges || []).find((x) => x.source === web && x.target === api);
    return { done: e && e.calls >= apiCalls, e, r };
  });
  s.checkStream('service graph: edge calls (paired CLIENT/SERVER)', sg.e && sg.e.calls === apiCalls, `${sg.e?.calls} of ${apiCalls}`);
  s.checkStream('service graph: edge errors', sg.e && sg.e.errors === 28, `${sg.e?.errors} of 28`);
  const edge = !CFG.stream ? {} : await c.get(`/api/servicegraph/edge?range=15m&source=${encodeURIComponent(web)}&target=${encodeURIComponent(api)}`);
  s.checkStream('service graph: edge detail', edge.status === 200, `HTTP ${edge.status} ${(edge.text || '').slice(0, 100)}`);

  // --- errors ---------------------------------------------------------------------------------------
  const eg = !CFG.stream ? {} : await until(async () => {
    const r = await c.get('/api/errors?range=1h');
    const g = (r.json?.groups || r.json || []).find?.((x) => x.service === api && /PaymentDeclined/.test(x.type));
    return { done: g && g.in_range >= 4, g };
  });
  s.checkStream('errors: PaymentDeclined grouped once with 4 occurrences', eg.g && eg.g.in_range === 4, `${eg.g?.in_range} of 4 · ${eg.g?.message}`);
  if (eg.g) {
    const ed = await c.get(`/api/errors/${eg.g.fingerprint}`);
    s.checkStream('error detail: stacktrace and sample traces', ed.status === 200 && /app\.js:42/.test(ed.json?.stacktrace || '') && (ed.json?.sample_traces || []).length > 0, `HTTP ${ed.status}`);
  }

  // --- deployments ------------------------------------------------------------------------------------
  // The module can be off (not released yet in the default installs): a skip, not a failure.
  const depProbe = await c.get('/api/deployments?range=1h');
  const depOff = depProbe.status === 404 && /turned off/.test(depProbe.json?.error || '');
  const dp = depOff || !CFG.stream ? {} : await until(async () => {
    const r = await c.get('/api/deployments?range=1h');
    const d = (r.json?.deployments || r.json || []).find?.((x) => x.service === api && x.version === '2.0.0');
    return { done: !!d, d, r };
  }, { timeout: 300000, every: 10000 });
  if (depOff) s.skip('deployments: api 2.0.0 detected', 'the deployments module is off in this installation');
  else s.checkStream('deployments: api 2.0.0 detected', dp.done, dp.d ? `previous ${dp.d.previous_version}` : JSON.stringify(dp.r?.json || {}).slice(0, 160));
  if (dp.d) {
    const dd = await c.get(`/api/deployments/${dp.d.id}`);
    s.check('deployment detail', dd.status === 200 && dd.json?.service === api, `HTTP ${dd.status}`);
    s.check('deployment: previous version is 1.0.0', (dd.json?.previous_version || dp.d.previous_version) === '1.0.0', dd.json?.previous_version);
  }

  // --- failure patterns ------------------------------------------------------------------------------
  const fp = !CFG.stream ? {} : await until(async () => {
    const r = await c.get('/api/failure-patterns?range=1h');
    const p = (r.json?.patterns || []).find((x) => x.callee === api && x.caller === web && x.kind === 'retry_storm');
    return { done: !!p, p, r };
  }, { timeout: 300000, every: 10000 });
  s.checkStream('failure patterns: retry storm web -> api', fp.done, fp.p ? fp.p.summary : JSON.stringify(fp.r?.json?.counts || fp.r?.json || {}).slice(0, 160));
  if (fp.p) {
    const fd = await c.get(`/api/failure-patterns/${fp.p.id}`);
    s.checkStream('failure pattern detail with evidence', fd.status === 200 && (fd.json?.sample_traces || []).length > 0, `HTTP ${fd.status}`);
  }

  // --- UI --------------------------------------------------------------------------------------------------
  const { visit } = await browser(s, c);
  await visit('/services', { expect: [api, web] });
  await visit(`/services/${encodeURIComponent(api)}`, { expect: ['/api/orders'] });
  await visit(`/services/${encodeURIComponent(api)}?tab=endpoints`, { expect: ['/api/users'] });
  await visit(`/services/${encodeURIComponent(api)}?tab=traces`, {});
  await visit('/service-map', { expect: [api] });
  await visit('/traces', {});
  await visit(`/traces/${v1.traceIds[0]}`, { expect: ['SELECT orders'] });
  await visit('/errors', CFG.stream ? { expect: ['PaymentDeclined'] } : {});
  if (eg.g) await visit(`/errors/${eg.g.fingerprint}`, { expect: ['card declined by issuer'] });
  if (!depOff) await visit('/deployments', dp.d ? { expect: ['2.0.0'] } : {});
  if (dp.d) await visit(`/deployments/${dp.d.id}`, { expect: ['2.0.0'] });
  await visit('/failure-patterns', {});
  if (fp.p) await visit(`/failure-patterns/${fp.p.id}`, { expect: [api] });
});
