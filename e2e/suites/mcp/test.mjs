// MCP server end to end against the running platform (docs/MCP.md in the
// platform repository), on an account of its own (account.mjs: admin
// create-account, checked with the module off, then admin module-optin mcp;
// deleted at the end).
//
// 1. Protocol and access: 405/401/403, initialize, tools/list, read-only.
// 2. Seed telemetry with known totals (lib.mjs plan()), then call every
//    tool over MCP and grade each answer twice: against the totals sent, and
//    against the portal API's answer to the same question (MCP only
//    translates, so both must agree).
// 3. The flag: before the opt-in the same account gets no MCP at all.
// Leaves <OUT_DIR>/mcp/seed.json for ai.mjs (real AI clients).
import { execFileSync } from 'node:child_process';
import { CFG, Suite, apiKey, until } from '../../lib/oop.mjs';
import { browser, visit } from '../../lib/ui.mjs';
import { tempAccount } from './account.mjs';
import { MCP_URL, McpClient, SECOND_ENV, emailRuleOff, plan, saveSeed, seed, PUBLIC_MCP_URL } from './lib.mjs';

const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

await new Suite('mcp').run(async (s) => {
  // --- the flag: without the opt-in the account gets nothing ------------------------
  const c = await tempAccount(s, 'mcpt', {
    beforeOptIn: async (oc) => {
      const me = (await oc.get('/api/me')).json;
      s.check('before the opt-in: module off', me?.modules?.mcp === false, JSON.stringify(me?.modules?.mcp));
      const no = await oc.post('/api/mcp/tokens', { name: 'should fail' });
      s.check('before the opt-in: creating an MCP key is refused (404)', no.status === 404, `HTTP ${no.status}`);
    },
  });
  const acc = { username: c.username, name: c.me.tenant?.org_name || c.username };
  s.check('after the opt-in: the account has the mcp module on', c.me.modules?.mcp === true, JSON.stringify(c.me.modules));

  // --- keys --------------------------------------------------------------------
  const created = await c.post('/api/mcp/tokens', { name: `e2e ${CFG.runId}` });
  s.check('create an MCP key (portal session, admin)', created.status === 201 && /^mcp_[0-9A-Za-z]{43}$/.test(created.json?.plain || ''), `HTTP ${created.status} ${created.json?.url || created.text.slice(0, 80)}`);
  s.check('the key comes with the server URL', created.json?.url === PUBLIC_MCP_URL, created.json?.url);
  const key = created.json.plain;
  const keyId = created.json.token.id;
  s.onCleanup(async () => { await c.del(`/api/mcp/tokens/${keyId}`); });
  const m = new McpClient(key);

  // --- protocol and access -------------------------------------------------------
  s.check('GET /mcp is 405 (no SSE stream)', (await m.raw(null, { method: 'GET' })).status === 405);
  const nokey = await m.raw({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { key: '' });
  s.check('no key: 401 with WWW-Authenticate', nokey.status === 401 && /Bearer/.test(nokey.headers.get('www-authenticate') || ''), `HTTP ${nokey.status}`);
  const fake = await m.raw({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { key: `mcp_${'A'.repeat(43)}` });
  s.check('unknown key: 401', fake.status === 401, `HTTP ${fake.status} ${fake.text.slice(0, 80)}`);
  const ingestKey = await apiKey(s, c, 'production');
  const asIngest = await m.raw({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { key: ingestKey.plain });
  s.check('an ingestion key is not an MCP key: 401', asIngest.status === 401, `HTTP ${asIngest.status}`);

  const init = await m.initialize();
  s.check('initialize', init.status === 200 && init.result?.serverInfo?.name === 'nochaos' && init.result?.protocolVersion === '2025-06-18', JSON.stringify(init.result?.serverInfo));
  s.check('initialize: instructions name the account', (init.result?.instructions || '').includes(acc.name), (init.result?.instructions || '').slice(0, 120));
  s.check('initialized notification: 202', (await m.raw({ jsonrpc: '2.0', method: 'notifications/initialized' })).status === 202);
  const list = await m.rpc('tools/list');
  const tools = list.result?.tools || [];
  const names = new Set(tools.map((t) => t.name));
  s.check('tools/list', tools.length >= 30, `${tools.length} tools`);
  s.check('every tool is read-only with an object schema', tools.every((t) => t.annotations?.readOnlyHint === true && t.inputSchema?.type === 'object'));
  s.check('tools of every module of the plan', ['whoami', 'list_services', 'search_traces', 'list_errors', 'query_logs', 'query_metrics', 'list_slos', 'list_alerts'].every((n) => names.has(n)));
  const who = await m.call('whoami');
  s.check('whoami: this account, as a viewer', who.data?.account?.id === c.tenant && who.data?.role === 'viewer', `${who.data?.account?.id} ${who.data?.role}`);

  // A reference client: the official MCP Inspector CLI (TypeScript SDK).
  const inspector = (...args) => {
    try {
      return JSON.parse(execFileSync('npx', ['-y', '@modelcontextprotocol/inspector@0.17.2', '--cli', MCP_URL, '--transport', 'http', '--header', `Authorization: Bearer ${key}`, ...args],
        { encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (e) { return { error: (e.stderr || e.message || '').toString().slice(-200) }; }
  };
  const il = inspector('--method', 'tools/list');
  s.check('MCP Inspector (official SDK client) lists the tools', (il.tools || []).length === tools.length, il.error || `${(il.tools || []).length} tools`);
  const iw = inspector('--method', 'tools/call', '--tool-name', 'whoami');
  s.check('MCP Inspector calls a tool', (iw.content?.[0]?.text || '').includes(c.tenant), iw.error || (iw.content?.[0]?.text || '').slice(0, 80));

  // Read-only for real: the key cannot change anything, nor read secrets.
  const direct = async (method, path, body) => (await fetch(`${CFG.url}${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).status;
  for (const [method, path, body] of [['POST', '/api/alerts', { name: 'x' }], ['GET', '/api/tokens'], ['GET', '/api/mcp/tokens'], ['GET', '/api/members'], ['POST', '/api/environments', { name: 'hacked' }], ['GET', '/grafana/api/datasources']]) {
    const st = await direct(method, path, body);
    s.check(`MCP key cannot ${method} ${path}`, st === 403, `HTTP ${st}`);
  }
  const bad = await m.call('search_traces', { service: 'x', limit: 9999 });
  s.check('invalid arguments come back as a tool error', bad.isError && /limit must be/.test(bad.text), bad.text.slice(0, 80));
  const badq = await m.call('query_metrics', { query: 'sum(' });
  s.check('a bad MetricsQL query comes back as a tool error with the store message', badq.isError && /HTTP 400/.test(badq.text), badq.text.slice(0, 100));

  // --- seed ---------------------------------------------------------------------
  const p = plan(CFG.runId);
  if (!((await c.get('/api/environments')).json || []).some((e) => e.name === SECOND_ENV)) await c.post('/api/environments', { name: SECOND_ENV });
  const keys = { production: ingestKey, staging: await apiKey(s, c, SECOND_ENV) };
  await emailRuleOff(s, c);
  const sent = await seed(c, keys, p);
  s.check('ingest seeded telemetry', sent.statuses.every((x) => x === 200), sent.statuses.join(','));
  saveSeed({ ...p, ...sent, tenant: c.tenant });
  s.info('seed', `${p.checkout} ${p.catalog} (run ${p.run})`);

  // --- RED: list_services -------------------------------------------------------
  const red = await until(async () => {
    const r = await m.call('list_services', { range: '15m', env: 'production' });
    const row = (n) => (r.data?.services || []).find((x) => x.service === n);
    const done = Math.round((row(p.checkout)?.rps || 0) * 900) >= 100 && Math.round((row(p.catalog)?.rps || 0) * 900) >= 120;
    return { done, co: row(p.checkout), ca: row(p.catalog), r };
  }, { timeout: 300000, every: 10000 });
  s.check('list_services: checkout requests (production, 15m)', near(red.co?.rps * 900, 100, 0.5), `${(red.co?.rps * 900)?.toFixed(2)} of 100`);
  s.check('list_services: checkout error rate 10%', near(red.co?.error_rate, 0.10, 0.005), red.co?.error_rate?.toFixed(4));
  s.check('list_services: catalog requests', near(red.ca?.rps * 900, 120, 0.5), `${(red.ca?.rps * 900)?.toFixed(2)} of 120`);
  s.check('list_services: catalog error rate 1.67%', near(red.ca?.error_rate, 2 / 120, 0.005), red.ca?.error_rate?.toFixed(4));
  s.check('list_services: totals (requests, errors) for clients that should not derive them', near(red.co?.requests, 100, 0.5) && near(red.co?.errors, 10, 0.5), `${red.co?.requests} requests, ${red.co?.errors} errors`);
  s.check('list_services: checkout is slower (p95)', red.co && red.ca && red.co.p95_ms > red.ca.p95_ms, `${red.co?.p95_ms} vs ${red.ca?.p95_ms} ms`);
  const portalRed = await c.get('/api/red/services?range=15m&env=production');
  const pco = (portalRed.json?.services || []).find((x) => x.service === p.checkout);
  s.check('list_services == portal /api/red/services', pco && near(pco.rps, red.co.rps, 1e-9) && pco.error_rate === red.co.error_rate, `${pco?.rps} / ${red.co?.rps}`);
  const stg = await until(async () => {
    const r = await m.call('list_services', { range: '15m', env: SECOND_ENV });
    const row = (r.data?.services || []).find((x) => x.service === p.checkout);
    return { done: Math.round((row?.rps || 0) * 900) >= 15, row };
  }, { timeout: 180000, every: 10000 });
  s.check('env filter: checkout in staging has 15 requests, no errors', near(stg.row?.rps * 900, 15, 0.5) && stg.row?.error_rate === 0, `${(stg.row?.rps * 900)?.toFixed(2)} of 15`);
  // Without env there is one row per (service, environment).
  const both = await m.call('list_services', { range: '15m' });
  const rowsCo = (both.data?.services || []).filter((x) => x.service === p.checkout);
  const sum = rowsCo.reduce((n, x) => n + x.rps * 900, 0);
  s.check('no env: checkout has a row per environment, 100 + 15', rowsCo.length === 2 && near(sum, 115, 0.5), rowsCo.map((x) => `${x.environment} ${(x.rps * 900).toFixed(1)}`).join(', '));
  const det = await m.call('get_service', { service: p.checkout, range: '15m', env: 'production' });
  s.check('get_service: both operations', det.text.includes('GET /cart') && det.text.includes('POST /checkout'), det.text.slice(0, 120));

  // --- traces --------------------------------------------------------------------
  const ops = await m.call('list_operations', { service: p.checkout });
  s.check('list_operations', ['GET /cart', 'POST /checkout'].every((o) => ops.text.includes(o)), ops.text.slice(0, 120));
  const errTraces = await until(async () => {
    const r = await m.call('search_traces', { service: p.checkout, errors: true, range: '15m', limit: 200 });
    return { done: Array.isArray(r.data) && r.data.length >= 10, r };
  }, { timeout: 180000, every: 10000 });
  s.check('search_traces errors=true: 10 failing checkout traces', errTraces.r.data?.length === 10 && errTraces.r.data.every((t) => t.errors > 0), `${errTraces.r.data?.length} of 10`);
  const portalTraces = await c.get(`/api/traces/search?service=${encodeURIComponent(p.checkout)}&errors=true&range=15m&limit=200`);
  s.check('search_traces == portal /api/traces/search', JSON.stringify([...(portalTraces.json || [])].map((t) => t.trace_id ?? t.traceID ?? t.id).sort()) === JSON.stringify([...errTraces.r.data].map((t) => t.trace_id ?? t.traceID ?? t.id).sort()));
  const slow = await m.call('search_traces', { service: p.checkout, min_duration: '150ms', range: '15m', limit: 200 });
  s.check('search_traces min_duration=150ms: the 40 POST /checkout', slow.data?.length === 40, `${slow.data?.length} of 40`);
  // Both reads of a trace still being indexed can differ: until they agree.
  const { trace, portalTrace } = await until(async () => {
    const t = await m.call('get_trace', { trace_id: sent.traceIds.checkout[60] });
    const p2 = await c.get(`/api/traces/${sent.traceIds.checkout[60]}`);
    return { done: (t.data?.trace?.spans || []).length === 3 && JSON.stringify(t.data) === JSON.stringify(p2.json), trace: t, portalTrace: p2 };
  }, { timeout: 60000, every: 3000 });
  s.check('get_trace: storefront client, checkout server, db span', (trace.data?.trace?.spans || []).length === 3, `${(trace.data?.trace?.spans || []).length} spans`);
  // On a mismatch, say where: the first differing path.
  const firstDiff = (a, b, path = '') => {
    if (JSON.stringify(a) === JSON.stringify(b)) return '';
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${path}.${k}`); if (d) return d; }
    }
    return `${path || '.'}: ${JSON.stringify(a)?.slice(0, 80)} vs ${JSON.stringify(b)?.slice(0, 80)}`;
  };
  s.check('get_trace == portal /api/traces/{id}', JSON.stringify(trace.data) === JSON.stringify(portalTrace.json), firstDiff(trace.data, portalTrace.json));

  // --- errors --------------------------------------------------------------------
  const eg = !CFG.stream ? {} : await until(async () => {
    const r = await m.call('list_errors', { range: '1h' });
    const g = (t) => (Array.isArray(r.data) ? r.data : []).find((x) => x.type === t && [p.checkout, p.catalog].includes(x.service));
    return { done: g('PaymentDeclined')?.in_range >= 10 && g('TimeoutError')?.in_range >= 2, pd: g('PaymentDeclined'), to: g('TimeoutError') };
  }, { timeout: 420000, every: 10000 }); // error grouping is a stream job (telemetry-insights)
  s.checkStream('list_errors: PaymentDeclined x10 in checkout', eg.pd?.in_range === 10 && eg.pd?.service === p.checkout, `${eg.pd?.in_range} of 10`);
  s.checkStream('list_errors: TimeoutError x2 in catalog', eg.to?.in_range === 2 && eg.to?.service === p.catalog, `${eg.to?.in_range} of 2`);
  if (eg.pd) {
    const ed = await m.call('get_error', { fingerprint: eg.pd.fingerprint });
    s.check('get_error: stack trace', /app\.js:42/.test(ed.data?.stacktrace || ''), (ed.data?.stacktrace || ed.text).slice(0, 80));
    const pe = await c.get(`/api/errors/${eg.pd.fingerprint}`);
    s.check('get_error == portal /api/errors/{fp}', pe.json?.total === ed.data?.total && pe.json?.message === ed.data?.message, `${pe.json?.total} / ${ed.data?.total}`);
  }

  // --- service map --------------------------------------------------------------
  const sm = await until(async () => {
    const r = await m.call('get_service_map', { range: '1h' });
    const has = (a, b) => (r.data?.edges || []).some((e) => e.from === a && e.to === b);
    return { done: has(p.storefront, p.checkout) && has(p.storefront, p.catalog), r };
  }, { timeout: 180000, every: 10000 });
  s.check('get_service_map: storefront -> checkout and -> catalog', sm.done, JSON.stringify(sm.r?.data?.edges || []).slice(0, 160));

  // --- logs -----------------------------------------------------------------------
  const lq = `service.name:="${p.checkout}" | stats by (severity_text) count() n`;
  const logs = await until(async () => {
    const r = await m.call('query_logs', { query: lq, range: '15m' });
    const by = Object.fromEntries((r.data?.result || []).map((x) => [x.severity_text, Number(x.n)]));
    return { done: by.INFO === 25 && by.ERROR === 10 && by.WARN === 4, by, r };
  }, { timeout: 180000, every: 10000 });
  s.check('query_logs (LogsQL stats): INFO 25, ERROR 10, WARN 4', logs.done, JSON.stringify(logs.by) + (logs.r?.isError ? ` ${logs.r.text}` : ''));
  const rows = await m.call('query_logs', { query: `service.name:="${p.checkout}" "card declined"`, range: '15m', limit: 50 });
  s.check('query_logs: text filter finds the 10 declined payments', rows.data?.rows === 10, `${rows.data?.rows} of 10`);
  const pl = await c.logsql(`_time:15m service.name:="${p.checkout}" "card declined"`, 50);
  s.check('query_logs == the logs explorer (Grafana datasource)', pl.length === rows.data?.rows, `${pl.length} / ${rows.data?.rows}`);
  const fields = await m.call('list_log_fields', { range: '15m', query: `service.name:="${p.checkout}"` });
  s.check('list_log_fields: service.name and severity_text', ['service.name', 'severity_text'].every((f) => (fields.data?.fields || []).some((x) => x.value === f)), (fields.data?.fields || []).map((x) => x.value).slice(0, 12).join(','));
  const pats = !CFG.stream ? {} : await until(async () => {
    const r = await m.call('list_log_patterns', { service: p.checkout, range: '1h' });
    return { done: (r.data?.patterns || r.data || []).length >= 3, r };
  }, { timeout: 240000, every: 15000 });
  s.checkStream('list_log_patterns: the 3 templates (stream job)', pats.done, pats.r?.text?.slice(0, 160));

  // --- metrics --------------------------------------------------------------------
  // An instant query only sees series with a point in the last 5 minutes
  // (Prometheus lookback); the gauge's last point is from the seed.
  const mq = `${p.metric}{run="${p.run}"}`;
  const met = await until(async () => {
    const r = await m.call('query_metrics', { query: `last_over_time(${mq}[15m])`, instant: true, range: '15m' });
    const by = Object.fromEntries((r.data?.result || []).map((x) => [x.metric.queue, Number(x.value?.[1])]));
    return { done: by.orders === 37 && by.emails === 5, by, r };
  }, { timeout: 180000, every: 10000 });
  s.check('query_metrics (instant): orders 37, emails 5', met.done, JSON.stringify(met.by) + (met.r?.isError ? ` ${met.r.text}` : ''));
  const pm = Object.fromEntries((await c.promql(`last_over_time(${mq}[15m])`)).map((x) => [x.metric.queue, Number(x.value[1])]));
  s.check('query_metrics == the metrics explorer (Grafana datasource)', pm.orders === met.by.orders && pm.emails === met.by.emails, JSON.stringify(pm));
  const range = await m.call('query_metrics', { query: `max(${mq}) by (queue)`, range: '15m' });
  s.check('query_metrics (range): a series per queue', (range.data?.result || []).length === 2 && range.data.result.every((x) => (x.values || []).length > 0), `${range.data?.result?.length} series`);
  const names2 = await m.call('list_metric_labels', { match: `{run="${p.run}"}` });
  s.check('list_metric_labels: finds the metric name', (names2.data?.values || []).includes(p.metric), (names2.data?.values || []).slice(0, 5).join(','));

  // --- the other tools answer -----------------------------------------------------
  for (const [name, args] of [['list_environments', {}], ['get_usage', {}], ['get_insights', {}], ['get_overview', { range: '15m' }], ['get_dependencies', { service: p.checkout, range: '15m' }],
    ['list_deployments', { range: '1h' }], ['list_failure_patterns', { range: '1h' }], ['list_slos', {}], ['list_alerts', {}], ['get_alert_summary', {}], ['get_alert_history', { limit: 5 }],
    ['list_schema_changes', { range: '1h' }], ['list_hosts', { range: '15m' }], ['get_frontend_overview', { range: '1h' }], ['search_sessions', { range: '1h', limit: 5 }]]) {
    if (!names.has(name)) { s.skip(`tool ${name}`, 'not listed (module off)'); continue; }
    const r = await m.call(name, args);
    s.check(`tool ${name} answers`, !r.isError && r.data !== null, r.isError ? r.text.slice(0, 100) : `${r.text.length} chars`);
  }

  // --- portal page (screenshot) --------------------------------------------------------
  try {
    const { page, state } = await browser(s, c);
    await visit(s, page, state, '/ai', { expect: ['AI / MCP', 'MCP keys', `e2e ${CFG.runId}`], label: 'portal settings ai-mcp' });
  } catch (e) { s.info('screenshot', e.message); }

  // --- last use and revocation ---------------------------------------------------------------
  const listed = ((await c.get('/api/mcp/tokens')).json || []).find((t) => t.id === keyId);
  s.check('the key list shows the last use', !!listed?.last_used_at, listed?.last_used_at);
  const rv = await c.del(`/api/mcp/tokens/${keyId}`);
  s.check('revoke the key', rv.status === 204, `HTTP ${rv.status}`);
  const after = await m.raw({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'whoami', arguments: {} } });
  s.check('a revoked key gets 401 at once', after.status === 401, `HTTP ${after.status}`);
});
