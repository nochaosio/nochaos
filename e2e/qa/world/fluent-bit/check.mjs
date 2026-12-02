// Fluent Bit scenario: exact counts of what the tail and syslog inputs shipped.
import { login, suite, poll, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-fb-${run}`;
const s = suite('fluent-bit');
await s.run(async () => {
  const c = await login();
  const rows = (name) => c.logsql(`_time:1h service.name:="${name}"`, 1000);
  const bySev = async (name) => {
    const q = await c.get(`/api/query/logs?range=1h&limit=50&query=${encodeURIComponent(`service.name:="${name}" | stats by (severity_text) count() hits`)}`);
    return Object.fromEntries((q.json?.result || []).map((x) => [x.severity_text, Number(x.hits)]));
  };
  const file = await poll(() => rows(`${svc}-file`), (r) => r.length >= 30, { timeout: 180000 });
  s.check('tail: 30 lines arrived (no loss, no duplicate)', file.length === 30, `${file.length} of 30`);
  s.check('tail: service.name from the resource processor', file.every((r) => r['service.name'] === `${svc}-file`));
  s.check('tail: body is the parsed message, not the raw line', file.every((r) => /^tw-fb-file \S+ order \d+ processed$/.test(r._msg)), file[0]?._msg);
  const sev = await bySev(`${svc}-file`);
  s.check('tail: severity from the parsed level (20 INFO, 7 WARN, 3 ERROR)', sev.INFO === 20 && sev.WARN === 7 && sev.ERROR === 3, JSON.stringify(sev));
  const orders = new Set(file.map((r) => r._msg.match(/order (\d+)/)?.[1]));
  s.check('tail: every order 0..29 once', orders.size === 30, `${orders.size} distinct`);

  const sys = await poll(() => rows(`${svc}-syslog`), (r) => r.length >= 10, { timeout: 90000 });
  s.check('syslog: 10 messages arrived', sys.length === 10, `${sys.length} of 10`);
  s.check('syslog: body is the MSG part', sys.length > 0 && sys.every((r) => /^tw-fb-syslog \S+ invoice \d$/.test(r._msg)), sys[0]?._msg);
  s.check('syslog: RFC 5424 header fields kept as attributes (host, appname, procid)', sys.length > 0 && sys.every((r) => r.host === 'billing-host' && r.ident === 'billing' && r.pid === '42'),
    JSON.stringify(Object.fromEntries(Object.entries(sys[0] || {}).filter(([k]) => !k.startsWith('_') && !['tenant.id', 'scope.name', 'scope.version'].includes(k)))));
  s.info('syslog severity', `${[...new Set(sys.map((r) => r.severity_text))]} (Fluent Bit does not map PRI to OTLP severity; customers need a processor for that)`);

  const svcs = (await c.get('/api/query/logs?range=1h&limit=50&query=' + encodeURIComponent(`service.name:~"${svc}" | stats by (service.name) count() hits`))).json?.result || [];
  s.check('log explorer API: two services, 30 + 10', svcs.length === 2 && svcs.reduce((a, x) => a + Number(x.hits), 0) === 40, JSON.stringify(svcs));
  await shots(c, 'fluent-bit', [
    { path: `/logs?q=${encodeURIComponent(`service.name:="${svc}-file"`)}&range=1h`, settle: 8000, name: 'logs-tail' },
    { path: `/logs?q=${encodeURIComponent(`service.name:="${svc}-syslog"`)}&range=1h`, settle: 8000, name: 'logs-syslog' },
  ]);
});
