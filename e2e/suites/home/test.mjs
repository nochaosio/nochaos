import { CFG, Suite, apiKey, ingest, ndjson, otlpLogs, otlpMetrics, signIn, until } from '../../lib/oop.mjs';
import { requests, sendRequests } from '../../lib/traffic.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('home').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const svc = `home-${CFG.runId}`;
  const marker = `home-${CFG.runId}`;
  const metric = `home_queue_depth_${CFG.runId}`;

  // 40 requests, 10 failing: error rate 25 %.
  const t = await sendRequests(c, key, { caller: `${svc}-web`, callee: svc, requests: requests(40, { errors: 10 }) });
  s.check('traffic accepted', t.ok, t.statuses.join(','));
  s.check('logs accepted', (await ingest(c, key, 'logs', otlpLogs({ 'service.name': svc }, Array.from({ length: 6 }, (_, i) => ({ body: `${marker} payment failed attempt ${i}`, severity: 'ERROR' }))))).status === 200);
  s.check('metrics accepted', (await ingest(c, key, 'metrics', otlpMetrics({ 'service.name': svc }, [{ name: metric, type: 'gauge', points: [{ agoMs: 120000, value: 70 }, { agoMs: 60000, value: 80 }, { agoMs: 1000, value: 90 }] }]))).status === 200);
  s.check('events accepted', (await ingest(c, key, 'events', ndjson(Array.from({ length: 3 }, (_, i) => ({ event_type: 'home.checkout_failed', marker, n: i }))))).status === 200);

  // --- overview -------------------------------------------------------------------
  const red = await until(async () => {
    const r = await c.get('/api/red/services?range=15m');
    const row = (r.json?.services || []).find((x) => x.service === svc);
    return { done: row && Math.round(row.rps * 900) >= 40, row };
  });
  s.check('RED: calls for the service', red.row && Math.abs(red.row.rps * 900 - 40) < 0.5, `${(red.row?.rps * 900)?.toFixed(2)} of 40`);
  s.check('RED: error rate 25 %', red.row && Math.abs(red.row.error_rate - 0.25) < 0.005, red.row?.error_rate);
  const ov = await c.get('/api/red/overview?range=15m');
  s.check('overview answers with current numbers', ov.status === 200 && ov.json?.current && ov.json.current.rps > 0, JSON.stringify(ov.json?.current || ov.text.slice(0, 120)));
  const ins = await c.get('/api/insights');
  s.check('insights answer', ins.status === 200, `HTTP ${ins.status}`);
  const h = await c.get('/api/health');
  s.check('health: no backend down', h.status === 200 && (h.json?.components || []).every((x) => x.status !== 'down'), (h.json?.components || []).map((x) => `${x.component}=${x.status}`).join(' '));

  // --- alerts -------------------------------------------------------------------------
  const base = { op: '>', window_s: 900, for_s: 0, severity: 'warning', environment: '', enabled: true };
  const rules = {
    apm: { ...base, name: `${marker} error rate`, kind: 'apm', threshold: 0.1, config: { service: svc, metric: 'error_rate' } },
    metrics: { ...base, name: `${marker} queue`, kind: 'metrics', threshold: 85, config: { query: `max(max_over_time(${metric}[10m]))` } },
    logs: { ...base, name: `${marker} logs`, kind: 'logs', threshold: 5, config: { query: `"${marker}" AND "payment failed"` } },
    events: { ...base, name: `${marker} events`, kind: 'events', threshold: 2, config: { event_type: 'home.checkout_failed' } },
  };
  const want = { apm: 0.25, metrics: 90, logs: 6, events: 3 };
  for (const [k, rule] of Object.entries(rules)) {
    const p = await until(async () => {
      const r = await c.post('/api/alerts/preview', rule);
      return { done: r.json?.value != null && Math.abs(r.json.value - want[k]) < 0.01, r };
    }, { timeout: 120000 });
    s.check(`preview (${k}) equals the data sent`, p.done, `value ${p.r?.json?.value} of ${want[k]} ${p.r?.json?.error || ''}`);
  }
  const bad = await c.post('/api/alerts', { ...rules.apm, op: '!=' });
  s.check('invalid comparison refused', bad.status === 400, bad.json?.error);
  const badW = await c.post('/api/alerts', { ...rules.apm, window_s: 5 });
  s.check('window under 60 s refused', badW.status === 400, badW.json?.error);
  const badQ = await c.post('/api/alerts/preview', { ...rules.metrics, config: { query: 'sum(' } });
  s.check('broken PromQL preview reports an error', badQ.status === 400 || !!badQ.json?.error, `HTTP ${badQ.status} ${badQ.json?.error}`);

  const ids = {};
  for (const [k, rule] of Object.entries(rules)) {
    const r = await c.post('/api/alerts', rule);
    ids[k] = r.json?.id;
    s.check(`create ${k} rule`, [200, 201].includes(r.status) && ids[k], `HTTP ${r.status} ${r.json?.error || ''}`);
    s.onCleanup(() => ids[k] && c.del(`/api/alerts/${ids[k]}`));
  }
  const firing = await until(async () => {
    const st = await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, (await c.get(`/api/alerts/${id}`)).json?.status?.state]));
    return { done: st.every(([, x]) => x === 'firing'), st };
  }, { timeout: 240000, every: 5000 });
  for (const [k, st] of firing.st || []) s.check(`${k} rule fires`, st === 'firing', st);
  const sum = await c.get('/api/alerts/summary');
  const mine = (sum.json?.firing || []).filter((f) => Object.values(ids).includes(f.id));
  s.check('summary lists the firing rules', mine.length === 4, `${mine.length} of 4 · total ${sum.json?.total}`);
  const list = await c.get('/api/alerts');
  s.check('alerts list agrees with the summary total', Array.isArray(list.json) && list.json.length === sum.json?.total, `${list.json?.length} vs ${sum.json?.total}`);

  // Raise the APM threshold above the data: it must recover.
  const upd = await c.put(`/api/alerts/${ids.apm}`, { ...rules.apm, threshold: 0.9 });
  s.check('edit rule', upd.status === 200 && upd.json?.threshold === 0.9, `HTTP ${upd.status} ${upd.json?.error || ''}`);
  const rec = await until(async () => ({ done: (await c.get(`/api/alerts/${ids.apm}`)).json?.status?.state === 'ok' }), { timeout: 180000, every: 5000 });
  s.check('edited rule recovers', rec.done);
  const hist = await c.get(`/api/alerts/${ids.apm}/history`);
  const tr = (hist.json || []).map((x) => `${x.from}->${x.to}`);
  s.check('history records firing and recovery', tr.some((x) => x.endsWith('->firing')) && tr.includes('firing->ok'), tr.join(' '));
  const gh = await c.get('/api/alerts/history');
  s.check('global history includes the rule', (gh.json || []).some((x) => x.rule_id === ids.apm || x.id === ids.apm || x.rule === ids.apm), `${gh.json?.length} entries`);

  // --- UI -----------------------------------------------------------------------------------
  const { visit } = await browser(s, c);
  await visit('/', { expect: [svc] });
  await visit('/alerts', { expect: [rules.metrics.name, rules.logs.name] });
  await visit(`/alerts/${ids.metrics}`, { expect: [rules.metrics.name, /firing/i] });
  await visit(`/alerts/${ids.apm}/edit`, { expect: [rules.apm.name] });
  await visit('/alerts/new', {});

  for (const [k, id] of Object.entries(ids)) {
    const d = await c.del(`/api/alerts/${id}`);
    s.check(`delete ${k} rule`, [200, 204].includes(d.status), `HTTP ${d.status}`);
    if ([200, 204].includes(d.status)) ids[k] = null;
  }
});
