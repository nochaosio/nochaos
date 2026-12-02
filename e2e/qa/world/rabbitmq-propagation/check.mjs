// RabbitMQ scenario: one trace per order across the queue, exact RED, errors and edge.
import { login, suite, poll, red, traces, trace, spanTag, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const prod = `tw-mq-${run}-checkout`, cons = `tw-mq-${run}-fulfillment`;
const s = suite('rabbitmq-propagation');
await s.run(async () => {
  const c = await login();
  const rp = await poll(() => red(c, prod), (r) => r?.requests >= 20, { timeout: 240000 });
  const rc = await poll(() => red(c, cons), (r) => r?.requests >= 20 && r?.errors >= 4, { timeout: 120000 });
  s.check('RED checkout: 20 requests (SERVER), 0 errors', rp?.requests === 20 && rp?.errors === 0, JSON.stringify(rp && { r: rp.requests, e: rp.errors }));
  s.check('RED fulfillment: 20 requests (CONSUMER spans), 4 errors', rc?.requests === 20 && rc?.errors === 4, JSON.stringify(rc && { r: rc.requests, e: rc.errors }));

  const list = await poll(() => traces(c, `service=${encodeURIComponent(prod)}`), (l) => l.length >= 20, { timeout: 90000 });
  s.check('traces: 20 traces start at checkout', list.length === 20, list.length);
  const both = list.filter((t) => t.services && t.services[prod] && t.services[cons]);
  s.check('propagation: every trace also has fulfillment spans (context crossed the queue)', both.length === 20, `${both.length} of 20`);
  const t = await trace(c, list[0]?.trace_id);
  const spans = (t?.spans || []).map((x) => ({ op: x.operationName, kind: spanTag(x, 'span.kind'), svc: t.processes?.[x.processID]?.serviceName, id: x.spanID, parent: x.references?.[0]?.spanID }));
  const kinds = [...new Set(spans.map((x) => x.kind))].sort().join(',');
  s.check('trace shape: server -> producer (checkout) -> consumer -> internal (fulfillment)', kinds === 'consumer,internal,producer,server', spans.map((x) => `${x.svc?.split('-').pop()}:${x.kind}:${x.op}`).join(' | '));
  const k = spans.find((x) => x.kind === 'consumer'), p = spans.find((x) => x.id === k?.parent);
  s.check('consumer span is a child of a checkout producer span', p?.kind === 'producer' && p?.svc === prod, `${k?.parent} -> ${p?.kind}/${p?.svc}`);
  const nprod = spans.filter((x) => x.kind === 'producer').length;
  s.info('producer spans per publish', `${nprod} (opentelemetry-instrumentation-pika 0.59b0 under opentelemetry-instrument nests a second "orders send" span; instrumentation behaviour, not the platform)`);
  const ms = (t?.spans || []).find((x) => spanTag(x, 'span.kind') === 'producer');
  s.check('messaging semantic attributes on the producer span', ms && /rabbitmq/.test(String(spanTag(ms, 'messaging.system'))), JSON.stringify((ms?.tags || []).filter((x) => /messaging|net|server/.test(x.key)).map((x) => `${x.key}=${x.value}`)));
  const errs = await traces(c, `service=${encodeURIComponent(cons)}&errors=true`);
  s.check('error filter: 4 failing traces', errs.length === 4, errs.length);

  const eg = await poll(async () => [].concat((await c.get('/api/errors?range=1h')).json || []).filter((g) => g.service === cons), (g) => g.some((x) => x.in_range >= 4), { timeout: 120000 });
  s.check('error group: one CardDeclined group x4 on the charge span (known duplicate status-only group: platform #64)', eg.length >= 1 && eg.length === 1 && /CardDeclined/.test(eg[0].type || '') && eg[0].in_range === 4 && eg[0].operation === 'charge card', eg.map((g) => `${g.type} "${g.message}" ${g.operation} x${g.in_range}`).join('; '));
  
  const logs = await poll(() => c.logsql(`_time:1h service.name:="${cons}" "tw-mq"`, 100), (r) => r.length >= 20, { timeout: 90000 });
  const lvl = logs.reduce((a, r) => ({ ...a, [r.severity_text]: (a[r.severity_text] || 0) + 1 }), {});
  s.check('logs: 20 lines (16 INFO, 4 ERROR) all with trace_id', logs.length === 20 && lvl.INFO === 16 && lvl.ERROR === 4 && logs.every((r) => r.trace_id), JSON.stringify(lvl));
  const ids = new Set(list.map((x) => x.trace_id));
  s.check('logs: every trace_id is one of the 20 order traces', logs.length > 0 && logs.every((r) => ids.has(r.trace_id)));

  const edge = await poll(async () => ((await c.get('/api/servicegraph?range=15m')).json?.edges || []).find((e) => e.source === prod && e.target === cons), (e) => e?.calls >= 20, { timeout: 240000, every: 10000 });
  s.check('service graph: checkout -> fulfillment messaging edge, 20 calls', edge?.calls === 20, JSON.stringify(edge || null)?.slice(0, 200));
  s.check('service graph: edge errors 4 (consumer-side failures)', edge?.errors === 4, edge?.errors);
  await shots(c, 'rabbitmq-propagation', [
    { path: `/traces/${list[0]?.trace_id}?range=15m`, wait: 'Waterfall', settle: 4000, name: 'trace-across-queue' },
    { path: '/service-map?range=15m', wait: cons, settle: 5000, name: 'service-map' },
    { path: '/services?range=15m', wait: cons, settle: 3000, name: 'services' },
  ]);
});
