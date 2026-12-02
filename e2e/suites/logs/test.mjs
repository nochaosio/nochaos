import { CFG, Suite, apiKey, ingest, otlpLogs, randHex, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('logs').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const svc = `logs-${CFG.runId}`;
  const traceId = randHex(32);
  const ip = (i) => `10.1.${i % 250}.${(i * 7) % 250}`;
  const logins = Array.from({ length: 30 }, (_, i) => ({ body: `user ${1000 + i} logged in from ${ip(i)}`, severity: 'INFO', agoMs: 90000 - i * 1000, attrs: { 'http.route': '/login', 'user.id': String(1000 + i) } }));
  const payments = Array.from({ length: 15 }, (_, i) => ({ body: `payment ${50000 + i} failed: timeout after ${200 + i * 10} ms`, severity: 'ERROR', agoMs: 80000 - i * 1000, attrs: { 'http.route': '/checkout' },
    ...(i < 5 ? { traceId, spanId: randHex(16) } : {}) }));
  const cache = Array.from({ length: 5 }, (_, i) => ({ body: `cache miss for key product:${700 + i}`, severity: 'WARN', agoMs: 70000 - i * 1000 }));
  const res = { 'service.name': svc, 'service.version': '1.4.2', 'host.name': 'logs-host-1' };
  s.check('ingest logins (gzip)', (await ingest(c, key, 'logs', otlpLogs(res, logins), { gzip: true })).status === 200);
  s.check('ingest payment errors', (await ingest(c, key, 'logs', otlpLogs(res, payments))).status === 200);
  s.check('ingest cache warnings', (await ingest(c, key, 'logs', otlpLogs(res, cache))).status === 200);
  const empty = await ingest(c, key, 'logs', '{"resourceLogs":[]}');
  s.check('empty payload accepted (OTLP partial success semantics)', empty.status === 200, `HTTP ${empty.status}`);
  const garbage = await ingest(c, key, 'logs', 'not json at all');
  s.check('malformed payload refused with 400', garbage.status === 400, `HTTP ${garbage.status} ${garbage.text.slice(0, 80)}`);

  // --- explorer (VictoriaLogs through the Grafana datasource) -----------------------
  const sel = `_time:15m service.name:="${svc}"`;
  const all = await until(async () => { const rows = await c.logsql(sel); return { done: rows.length >= 50, rows }; });
  s.check('explorer: all 50 lines', all.rows?.length === 50, `${all.rows?.length} of 50`);
  const stats = await c.logsql(`${sel} | stats by (severity_text) count() n`);
  const by = Object.fromEntries(stats.map((r) => [r.severity_text, Number(r.n)]));
  s.check('explorer: counts by severity', by.INFO === 30 && by.ERROR === 15 && by.WARN === 5, JSON.stringify(by));
  const route = await c.logsql(`${sel} http.route:="/checkout"`);
  s.check('explorer: attribute filter (http.route)', route.length === 15, `${route.length} of 15`);
  const corr = await c.logsql(`${sel} trace_id:="${traceId}"`);
  s.check('explorer: trace correlation (trace_id)', corr.length === 5, `${corr.length} of 5`);
  const full = await c.logsql(`${sel} "timeout after"`);
  s.check('explorer: full-text search', full.length === 15, `${full.length} of 15`);
  const row = all.rows?.[0] || {};
  s.check('explorer: resource attributes kept (service.version, host.name)', row['service.version'] === '1.4.2' && row['host.name'] === 'logs-host-1', JSON.stringify(row).slice(0, 200));

  // --- patterns (Flink log-patterns job) ------------------------------------------------------
  const pt = !CFG.stream ? {} : await until(async () => {
    const r = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&limit=50`);
    const ps = r.json?.patterns || [];
    return { done: ps.reduce((n, p) => n + p.count, 0) >= 50, ps, j: r.json };
  }, { timeout: 240000, every: 5000 });
  const ps = pt.ps || [];
  s.checkStream('patterns: three templates', ps.length === 3, ps.map((p) => `${p.count}× ${p.template}`).join(' | '));
  const login = ps.find((p) => /logged in/.test(p.template));
  const pay = ps.find((p) => /payment/.test(p.template));
  const miss = ps.find((p) => /cache miss/.test(p.template));
  s.checkStream('patterns: counts 30 / 15 / 5', login?.count === 30 && pay?.count === 15 && miss?.count === 5, `${login?.count} / ${pay?.count} / ${miss?.count}`);
  s.checkStream('patterns: severities', /info/i.test(login?.severity) && /error/i.test(pay?.severity) && /warn/i.test(miss?.severity), `${login?.severity} ${pay?.severity} ${miss?.severity}`);
  s.checkStream('patterns: variable parts masked in the template', login && !/\d{4}/.test(login.template) && !/10\.1\./.test(login.template), login?.template);
  s.checkStream('patterns: example masks the IP address', login && !/10\.1\.\d+\.\d+/.test(login.example || ''), login?.example);
  s.checkStream('patterns: shares add up to 1', Math.abs(ps.reduce((n, p) => n + p.share, 0) - 1) < 0.01, ps.map((p) => p.share).join(' + '));
  s.checkStream('patterns: summary counts', pt.j?.summary?.logs >= 50 && pt.j?.summary?.patterns >= 3, JSON.stringify(pt.j?.summary));
  const errs = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&severity=error`);
  s.checkStream('patterns: severity filter', (errs.json?.patterns || []).length === 1 && errs.json.patterns[0].id === pay?.id, `${errs.json?.patterns?.length}`);
  const q = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&q=cache`);
  s.checkStream('patterns: text filter', (q.json?.patterns || []).length === 1 && q.json.patterns[0].id === miss?.id, `${q.json?.patterns?.length}`);
  if (pay) {
    const d = await c.get(`/api/logs/patterns/${pay.id}?range=15m`);
    s.check('pattern detail', d.status === 200 && JSON.stringify(d.json).includes('timeout'), `HTTP ${d.status}`);
  }
  const bad = await c.get('/api/logs/patterns?range=2y');
  s.check('patterns: invalid range refused', bad.status === 400, `HTTP ${bad.status}`);

  // --- UI -------------------------------------------------------------------------------------
  const { visit } = await browser(s, c);
  await visit(`/logs?q=${encodeURIComponent(`service.name:="${svc}"`)}&range=15m`, { expect: ['timeout after'], settle: 6000 });
  await visit('/log-patterns', CFG.stream ? { expect: [svc] } : {});
  if (pay) await visit(`/log-patterns/${pay.id}`, { expect: ['payment'] });
});
