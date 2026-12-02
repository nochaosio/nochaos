// Cron scenario: every short-lived run's telemetry arrived (flush on exit) and the heartbeat follows the runs.
import { login, suite, poll, traces, trace, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-cron-${run}`;
const slug = svc.toLowerCase();
const s = suite('cron-heartbeats');
await s.run(async () => {
  const c = await login();
  const list = await poll(() => traces(c, `service=${encodeURIComponent(svc)}`), (l) => l.length >= 5, { timeout: 180000 });
  s.check('5 runs -> 5 traces (each process flushed before exiting)', list.length === 5, list.length);
  s.check('each trace has 3 spans (run, dump, upload)', list.length > 0 && list.every((t) => t.spans === 3), JSON.stringify(list.map((t) => t.spans)));
  const errs = await traces(c, `service=${encodeURIComponent(svc)}&errors=true`);
  s.check('1 failed run in the error filter', errs.length === 1, errs.length);
  const runs = (await Promise.all(list.map((t) => trace(c, t.trace_id)))).map((t) => (t?.spans || []).find((x) => x.operationName === 'backup run')?.tags?.find((x) => x.key === 'job.run')?.value).map(Number).sort();
  s.check('job.run 1..5 once each', runs.join(',') === '1,2,3,4,5', runs.join(','));
  const logs = await poll(() => c.logsql(`_time:1h service.name:="${svc}" "tw-cron"`, 100), (r) => r.length >= 5, { timeout: 90000 });
  const lv = logs.reduce((a, r) => ({ ...a, [r.severity_text]: (a[r.severity_text] || 0) + 1 }), {});
  s.check('logs: 4 INFO + 1 ERROR, all with trace_id', logs.length === 5 && lv.INFO === 4 && lv.ERROR === 1 && logs.every((r) => r.trace_id), JSON.stringify(lv));

  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.name?.includes(slug));
  s.check('heartbeat: last ping recorded from the last successful run', hb?.last_ping_at && Date.now() - Date.parse(hb.last_ping_at) < 300000, hb?.last_ping_at);
  const ok = await poll(async () => (await c.get(`/api/alerts/${hb?.id}`)).json?.status?.state, (st) => st === 'ok', { timeout: 90000 });
  s.check('heartbeat: ok right after the pings', ok === 'ok', ok);
  const fired = await poll(async () => (await c.get(`/api/alerts/${hb?.id}`)).json?.status?.state, (st) => st === 'firing', { timeout: 240000, every: 10000 });
  s.check('heartbeat: firing after 60 s without a successful run (the failed run did not ping)', fired === 'firing', fired);
  const hist = ((await c.get(`/api/alerts/${hb?.id}/history`)).json || []).map((t) => `${t.from}->${t.to}`);
  s.check('heartbeat history: ok -> firing', hist.includes('ok->firing'), hist.join(' '));
  // Python's stdlib default User-Agent, as a customer's job would send it.
  const probe = await fetch(`${process.env.HB_URL}`, { method: 'POST', headers: { 'user-agent': 'Python-urllib/3.13' } });
  s.check('a ping with Python\'s default User-Agent reaches the API (platform #113)', probe.status !== 403, `HTTP ${probe.status} ${probe.headers.get('server')}`);
  await shots(c, 'cron-heartbeats', [
    { path: '/heartbeats', wait: slug, settle: 3000, name: 'heartbeats-firing' },
    { path: `/traces?service=${encodeURIComponent(svc)}&range=15m`, wait: svc, settle: 4000, name: 'traces-runs' },
  ]);
});
