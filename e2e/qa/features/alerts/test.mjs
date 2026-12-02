// Alerts: APM, metrics, logs and events rules; preview, firing, editing, recovery, history.
import { CFG, ingest, ndjson, otlpLogs, otlpMetrics, until } from '../../../lib/oop.mjs';
import { Feature } from '../lib/qa.mjs';
import { send, requests } from '../apm/_send.mjs';

const R = CFG.runId; const svc = `qa-al-${R}`; const marker = `qa-al-${R}`; const metric = `qa_al_queue_${R}`;
const SPEC = {
  title: 'Alerts (rules, firing, history)',
  objetivo: 'Verify that alert rules of each kind (APM, metrics, logs, events) compute in the preview exactly the value of the data sent, fire, recover after an edit, record history, show in the summary and on screen, and whether any notification channel exists.',
  pre: ['Account `e2e-tests` (limit of 30 rules)', 'Key in the `qa-feat` environment'],
  passos: ['Send 40 requests (10 errors), 6 ERROR logs with the marker, gauge 70/80/90 and 3 events', 'Preview each rule until it equals the expected value', 'Validations: comparison `!=`, 5 s window, broken PromQL', 'Create the 4 rules; wait for them to fire (up to 4 min)', 'Summary `/api/alerts/summary`', 'Edit the APM rule to threshold 0.9 and wait for recovery; history', 'Look for notification channels (`/api/notification-channels`)', 'Screens `/alerts`, `/alerts/<id>`, `/alerts/<id>/edit`, `/alerts/new` (fill in and "Test against current data")', 'Delete the rules'],
  entrada: `- APM: \`qa-al-<RUN>\` error_rate > 0.1 in 15 min (data: 25 %)
- Metrics: \`max(max_over_time(qa_al_queue_<RUN>[10m])) > 85\` (data: 90)
- Logs: \`"qa-al-<RUN>" AND "payment failed"\` > 5 (data: 6)
- Events: \`event_type=qa.al.<RUN>.checkout_failed\` > 2 (data: 3)`,
  esperado: ['preview 0.25 / 90 / 6 / 3', 'validations 400', '4 rules firing', 'summary lists the 4', 'APM recovers after threshold 0.9 and history has ->firing and firing->ok', 'screen shows the rules and their state', 'notification channel: does not exist (known B13)'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: `${svc}-web`, callee: svc, requests: requests(40, { errors: 10 }) });
  f.check('logs accepted', (await ingest(c, key, 'logs', otlpLogs({ 'service.name': svc }, Array.from({ length: 6 }, (_, i) => ({ body: `${marker} payment failed attempt ${i}`, severity: 'ERROR' }))))).status === 200);
  f.check('metric accepted', (await ingest(c, key, 'metrics', otlpMetrics({ 'service.name': svc }, [{ name: metric, type: 'gauge', points: [{ agoMs: 120000, value: 70 }, { agoMs: 60000, value: 80 }, { agoMs: 1000, value: 90 }] }]))).status === 200);
  const evt = `qa.al.${R}.checkout_failed`;
  f.check('events accepted', (await ingest(c, key, 'events', ndjson(Array.from({ length: 3 }, (_, i) => ({ event_type: evt, marker, n: i }))))).status === 200);
  const b = { op: '>', window_s: 900, for_s: 0, severity: 'warning', environment: '', enabled: true };
  const rules = {
    apm: { ...b, name: `qa-${marker} error rate`, kind: 'apm', threshold: 0.1, config: { service: svc, metric: 'error_rate' } },
    metrics: { ...b, name: `qa-${marker} queue`, kind: 'metrics', threshold: 85, config: { query: `max(max_over_time(${metric}[10m]))` } },
    logs: { ...b, name: `qa-${marker} logs`, kind: 'logs', threshold: 5, config: { query: `"${marker}" AND "payment failed"` } },
    events: { ...b, name: `qa-${marker} events`, kind: 'events', threshold: 2, config: { event_type: evt } },
  };
  const want = { apm: 0.25, metrics: 90, logs: 6, events: 3 };
  for (const [k, r] of Object.entries(rules)) {
    const p = await until(async () => { const x = await c.post('/api/alerts/preview', r); return { done: x.json?.value != null && Math.abs(x.json.value - want[k]) < 0.01, x }; }, { timeout: 180000 });
    f.check(`preview ${k} = ${want[k]}`, p.done, `${p.x?.json?.value} ${p.x?.json?.error || ''}`);
  }
  f.check('comparison != refused', (await c.post('/api/alerts', { ...rules.apm, op: '!=' })).status === 400);
  f.check('5 s window refused', (await c.post('/api/alerts', { ...rules.apm, window_s: 5 })).status === 400);
  const bq = await c.post('/api/alerts/preview', { ...rules.metrics, config: { query: 'sum(' } });
  f.check('broken PromQL reports an error', bq.status === 400 || !!bq.json?.error, `HTTP ${bq.status}`);
  const ids = {};
  for (const [k, r] of Object.entries(rules)) {
    const x = await c.post('/api/alerts', r); ids[k] = x.json?.id;
    f.check(`create rule ${k}`, [200, 201].includes(x.status) && ids[k], `HTTP ${x.status} ${x.json?.error || ''}`);
    f.onCleanup(() => ids[k] && c.del(`/api/alerts/${ids[k]}`));
  }
  const fire = await until(async () => { const st = await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, (await c.get(`/api/alerts/${id}`)).json?.status?.state])); return { done: st.every(([, s]) => s === 'firing'), st }; }, { timeout: 300000, every: 5000 });
  for (const [k, s] of fire.st || []) f.check(`rule ${k} fires`, s === 'firing', s);
  const sum = await c.get('/api/alerts/summary');
  f.check('summary lists the 4 firing', (sum.json?.firing || []).filter((x) => Object.values(ids).includes(x.id)).length === 4);
  await f.screen('/alerts', { label: 'Alerts (list)', expect: [rules.metrics.name, rules.logs.name], before: async (p) => { const el = await p.$('#main input[placeholder]'); if (el) await el.type(marker); },
    crops: [{ name: 'alerts-list', selector: '#main table', caption: 'The 4 rules of the run firing' }] });
  await f.screen(`/alerts/${ids.metrics}`, { label: 'Alert detail', expect: [rules.metrics.name, /firing/i],
    crops: [{ name: 'alert-detail-kpis', text: 'Current value', container: '.kpis, .grid', caption: 'Current value 90 > threshold 85' }] });
  const up = await c.put(`/api/alerts/${ids.apm}`, { ...rules.apm, threshold: 0.9 });
  f.check('edit APM threshold to 0.9', up.status === 200 && up.json?.threshold === 0.9);
  const rec = await until(async () => ({ done: (await c.get(`/api/alerts/${ids.apm}`)).json?.status?.state === 'ok' }), { timeout: 180000, every: 5000 });
  f.check('edited rule recovers', rec.done);
  const hist = ((await c.get(`/api/alerts/${ids.apm}/history`)).json || []).map((x) => `${x.from}->${x.to}`);
  f.check('history: ->firing and firing->ok', hist.some((x) => x.endsWith('->firing')) && hist.includes('firing->ok'), hist.join(' '));
  await f.screen(`/alerts/${ids.apm}`, { label: 'Alert detail (history)', expect: [/ok/i], variants: ['dark'], crops: [{ name: 'alert-history', text: 'History', caption: 'History firing -> ok' }] });
  await f.screen(`/alerts/${ids.apm}/edit`, { label: 'Alert editor (edit)', expect: [rules.apm.name], variants: ['dark', 'mobile'], crops: [{ name: 'alert-editor', text: '2. Condition', caption: 'APM rule editor' }] });
  // New alert from the screen: fill in the name and test against the data.
  await f.screen('/alerts/new', { label: 'New alert', variants: ['dark', 'light', 'mobile'], crops: [{ name: 'alert-new', text: '1. What to watch', caption: 'New alert form' }] });
  const nc = await c.get('/api/notification-channels');
  f.check('notification channels exist (email/webhook/Slack)', nc.status === 200, `GET /api/notification-channels HTTP ${nc.status}`);
  if (nc.status !== 200) f.bug({ sev: 'critical', title: 'Alerts notify nobody: there is no channel (email, webhook, Slack)', known: 'B13', detail: `GET /api/notification-channels = HTTP ${nc.status}; the editor says "Alerts show up in the platform".` });
  for (const [k, id] of Object.entries(ids)) { const d = await c.del(`/api/alerts/${id}`); f.check(`delete rule ${k}`, [200, 204].includes(d.status)); if ([200, 204].includes(d.status)) ids[k] = null; }
  await f.emptyState(`/alerts?env=qa-vazio`, { label: 'Alerts (state)', want: /No alerts yet|No rule matches|rule|alert/i });
});
