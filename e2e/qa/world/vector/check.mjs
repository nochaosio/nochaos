// Vector scenario: exact counts of what the file and syslog sources shipped.
import { login, suite, poll, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-vec-${run}`;
const s = suite('vector');
await s.run(async () => {
  const c = await login();
  const rows = (name) => c.logsql(`_time:1h service.name:="${name}"`, 1000);
  const stats = async (q) => Object.fromEntries(((await c.get(`/api/query/logs?range=1h&limit=50&query=${encodeURIComponent(q)}`)).json?.result || []).map((x) => [Object.values(x).find((v, i) => Object.keys(x)[i] !== 'hits'), Number(x.hits)]));
  const app = await poll(() => rows(`${svc}-app`), (r) => r.length >= 40, { timeout: 180000 });
  s.check('file: 40 JSON lines arrived (no loss, no duplicate)', app.length === 40, `${app.length} of 40`);
  s.check('file: every request 0..39 once', new Set(app.map((r) => r._msg.match(/request (\d+)/)?.[1])).size === 40);
  const sev = await stats(`service.name:="${svc}-app" | stats by (severity_text) count() hits`);
  s.check('file: severity mapped by VRL (32 INFO, 6 WARN, 2 ERROR)', sev.INFO === 32 && sev.WARN === 6 && sev.ERROR === 2, JSON.stringify(sev));
  const st = await stats(`service.name:="${svc}-app" | stats by (http.response.status_code) count() hits`);
  s.check('file: int attribute http.response.status_code (32 x 200, 6 x 404, 2 x 500)', st['200'] === 32 && st['404'] === 6 && st['500'] === 2, JSON.stringify(st));
  const route = await stats(`service.name:="${svc}-app" | stats by (http.route) count() hits`);
  s.check('file: http.route split 20/20', route['/api/cart'] === 20 && route['/api/checkout'] === 20, JSON.stringify(route));

  const sys = await poll(() => rows(`${svc}-syslog`), (r) => r.length >= 12, { timeout: 90000 });
  s.check('syslog: 12 messages arrived', sys.length === 12, `${sys.length} of 12`);
  const ssev = await stats(`service.name:="${svc}-syslog" | stats by (severity_text) count() hits`);
  s.check('syslog: PRI severity mapped (8 INFO, 3 WARNING, 1 ERR)', ssev.INFO === 8 && ssev.WARNING === 3 && ssev.ERR === 1, JSON.stringify(ssev));
  s.check('syslog: host.name on the resource, appname as attribute', sys.length > 0 && sys.every((r) => r['host.name'] === 'db-host' && r['syslog.appname'] === 'postgres'), JSON.stringify(sys[0] || {}).slice(0, 300));
  const lv = await stats(`service.name:="${svc}-syslog" | stats by (level) count() hits`);
  s.info('syslog level facet (from severity_number)', JSON.stringify(lv));
  await shots(c, 'vector', [
    { path: `/logs?q=${encodeURIComponent(`service.name:="${svc}-app"`)}&range=1h`, settle: 8000, name: 'logs-file' },
    { path: `/logs?q=${encodeURIComponent(`service.name:="${svc}-syslog"`)}&range=1h`, settle: 8000, name: 'logs-syslog' },
  ]);
});
