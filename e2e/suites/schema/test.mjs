import { CFG, Suite, apiKey, ingest, otlpLogs, otlpTraces, randHex, signIn, sleep, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('schema').run(async (s) => {
  const c = await signIn(s);
  // Schema changes sit behind the module.schema flag (off in production):
  // with it off the API answers 404 and the page is hidden; nothing to test.
  if (c.me?.modules?.schema === false) {
    const off = await c.get('/api/schema/changes?range=1h');
    s.check('module.schema off: the API answers 404', off.status === 404, `HTTP ${off.status}`);
    s.skip('schema changes', 'module.schema is off for this account');
    return;
  }
  const key = await apiKey(s, c);
  const svc = `schema-${CFG.runId}`;
  const op = 'GET /api/profile';
  const span = (agoMs, a) => ({ traceId: randHex(32), spanId: randHex(16), name: op, kind: 2, startMs: agoMs, durMs: 12, attrs: a });
  const base = { 'http.request.method': 'GET', 'http.route': '/api/profile', 'http.response.status_code': 200, 'user.tier': 'gold' };
  const res = { 'service.name': svc };
  const logRec = (agoMs, extra = {}) => ({ body: 'profile served', agoMs, attrs: { 'user.tier': 'gold', 'http.route': '/api/profile', ...extra } });
  const send = async (label, spans, logs) => {
    const a = await ingest(c, key, 'traces', otlpTraces(res, spans));
    const b = await ingest(c, key, 'logs', otlpLogs(res, logs));
    s.check(label, a.status === 200 && b.status === 200, `${a.status} ${b.status}`);
  };
  // The job takes event times up to 10 minutes old and learns for 10
  // minutes of event time, judging each minute when the next one starts.
  const nextMinute = async () => { const ms = 60000 - (Date.now() % 60000) + 3000; s.info('waiting for the next minute', `${Math.round(ms / 1000)} s`); await sleep(ms); };
  const back = Array.from({ length: 19 }, (_, i) => 570000 - i * 30000); // 9.5 min ago .. now
  await send('baseline, the last 9.5 minutes', back.map((ago) => span(ago, base)), back.map((ago) => logRec(ago)));
  await nextMinute();
  await send('baseline, minute 1 (learning completes)', [span(2000, base), span(1000, base)], [logRec(1000)]);
  await nextMinute();
  await send('baseline, minute 2', [span(2000, base), span(1000, base)], [logRec(1000)]);
  await nextMinute();
  // A new key, user.tier as a number, and the deprecated http.method.
  const drift = { ...base, 'user.tier': 3, 'feature.flag': 'beta-checkout', 'http.method': 'GET' };
  await send('drift minute', [span(3000, drift), span(2000, drift), span(1000, drift)], [logRec(2000, { 'tenant.plan': 'pro' }), logRec(1000, { 'tenant.plan': 'pro' })]);
  await nextMinute();
  const tail = async () => { await ingest(c, key, 'traces', otlpTraces(res, [span(1000, base)])); await ingest(c, key, 'logs', otlpLogs(res, [logRec(1000)])); };
  await tail();

  const want = ['attribute_added', 'type_changed'];
  const ch = await until(async () => {
    await tail();
    const r = await c.get(`/api/schema/changes?range=1h&service=${encodeURIComponent(svc)}`);
    const list = r.json?.changes || [];
    return { done: want.every((k) => list.some((x) => x.kind === k)) && list.some((x) => x.signal === 'logs'), list, j: r.json };
  }, { timeout: 240000, every: 15000 });
  const list = ch.list || [];
  const find = (kind, attr, signal = 'traces') => list.find((x) => x.kind === kind && x.attribute === attr && x.signal === signal);
  s.check('change: feature.flag added on the span operation', find('attribute_added', 'feature.flag')?.subject === op, JSON.stringify(find('attribute_added', 'feature.flag') || list.map((x) => `${x.signal}:${x.kind}:${x.attribute}`)));
  const tc = find('type_changed', 'user.tier');
  s.check('change: user.tier string -> int', tc && /str/i.test(tc.old_value) && /int/i.test(tc.new_value), tc ? `${tc.old_value} -> ${tc.new_value}` : '');
  const dep = list.find((x) => ['semconv_rename', 'deprecated_attribute'].includes(x.kind) && x.attribute === 'http.method');
  s.check('change: deprecated http.method reported (rename of http.request.method)', !!dep, dep ? `${dep.kind} ${dep.old_value} ${dep.new_value}` : '');
  s.check('change: tenant.plan added on the log scope', !!find('attribute_added', 'tenant.plan', 'logs'), '');
  s.check('no false positives on the baseline keys', !list.some((x) => x.kind === 'attribute_added' && ['http.route', 'http.request.method', 'http.response.status_code'].includes(x.attribute)));
  s.check('summary counts', ch.j?.summary?.total === list.length && ch.j?.summary?.open >= 1, JSON.stringify(ch.j?.summary));

  const only = await c.get(`/api/schema/changes?range=1h&service=${encodeURIComponent(svc)}&kind=type_changed`);
  s.check('filter: kind', (only.json?.changes || []).length >= 1 && only.json.changes.every((x) => x.kind === 'type_changed'));
  const logsOnly = await c.get(`/api/schema/changes?range=1h&service=${encodeURIComponent(svc)}&signal=logs`);
  s.check('filter: signal', (logsOnly.json?.changes || []).length >= 1 && logsOnly.json.changes.every((x) => x.signal === 'logs'));
  const badKind = await c.get('/api/schema/changes?kind=nope');
  s.check('unknown kind refused', badKind.status === 400, `HTTP ${badKind.status}`);

  // The learned schema is written after the change events: wait for the drift minute's keys.
  const learned = await until(async () => {
    const at = await c.get(`/api/schema/attributes?service=${encodeURIComponent(svc)}&signal=traces`);
    const subj = (at.json?.subjects || at.json || []).find?.((x) => x.subject === op);
    return { done: !!subj?.attributes?.some((x) => x.attribute === 'feature.flag'), subj };
  }, { timeout: 240000, every: 10000 });
  const subj = learned.subj;
  const attr = (n) => subj?.attributes?.find((x) => x.attribute === n);
  s.check('learned schema: the operation and its keys', subj && ['http.route', 'http.request.method', 'feature.flag'].every((n) => attr(n)), (subj?.attributes || []).map((x) => `${x.attribute}:${x.value_type}`).join(' '));
  s.check('learned schema: http.method flagged deprecated with replacement', attr('http.method')?.semconv?.status === 'deprecated' && attr('http.method')?.semconv?.replacement === 'http.request.method', JSON.stringify(attr('http.method')?.semconv));
  s.check('learned schema: http.route is stable semconv', attr('http.route')?.semconv?.status === 'stable', JSON.stringify(attr('http.route')?.semconv));

  if (tc) {
    const ack = await c.post(`/api/schema/changes/${tc.id}/ack`);
    s.check('acknowledge a change', [200, 204].includes(ack.status), `HTTP ${ack.status}`);
    const after = (await c.get(`/api/schema/changes?range=1h&service=${encodeURIComponent(svc)}`)).json?.changes?.find((x) => x.id === tc.id);
    s.check('acknowledged by the user, with time', after?.acked_by && after?.acked_at, `${after?.acked_by} ${after?.acked_at}`);
    const open = await c.get(`/api/schema/changes?range=1h&service=${encodeURIComponent(svc)}&status=open`);
    s.check('status=open leaves it out', !(open.json?.changes || []).some((x) => x.id === tc.id));
  }
  const badAck = await c.post('/api/schema/changes/zzzz/ack');
  s.check('ack with an invalid id refused', [400, 404].includes(badAck.status), `HTTP ${badAck.status}`);

  const { visit } = await browser(s, c);
  await visit(`/schema?service=${encodeURIComponent(svc)}`, { expect: ['feature.flag', 'http.method'] }); // user.tier was acknowledged above: open changes only
});
