// Collector pipeline scenario: what the processors kept, changed and delivered after the outage.
import { createHash } from 'node:crypto';
import { login, suite, poll, traces, trace, spanTag, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-col-${run}`;
const s = suite('collector-pipeline');
await s.run(async () => {
  const c = await login();
  const list = await poll(() => traces(c, `service=${encodeURIComponent(svc)}`, '1h'), (l) => l.length >= 15, { timeout: 180000 });
  s.check('tail sampling: 15 of 30 traces kept (10 errors + 5 flagged)', list.length === 15, list.length);
  const errs = await traces(c, `service=${encodeURIComponent(svc)}&errors=true`, '1h');
  s.check('tail sampling: all 10 error traces kept', errs.length === 10, errs.length);
  const spans = (await Promise.all(list.map((t) => trace(c, t.trace_id)))).flatMap((t) => t?.spans || []);
  const ns = spans.map((x) => Number(spanTag(x, 'order.n'))).sort((a, b) => a - b);
  s.check('tail sampling: exactly orders 0..14 (the 15 OK unflagged dropped)', ns.join(',') === Array.from({ length: 15 }, (_, i) => i).join(','), ns.join(','));
  s.check('attributes: Authorization header attribute deleted', spans.length > 0 && spans.every((x) => spanTag(x, 'http.request.header.authorization') === undefined));
  const sp = spans.find((x) => spanTag(x, 'order.n') === '3');
  const email = spanTag(sp || {}, 'user.email');
  const sha256 = createHash('sha256').update('cliente3@example.com').digest('hex');
  const sha1 = createHash('sha1').update('cliente3@example.com').digest('hex');
  s.check('attributes: user.email hashed (no plain address stored)', email && !/@/.test(email) && [sha256, sha1].includes(email), `${email} (${email === sha256 ? 'sha256' : email === sha1 ? 'sha1' : '?'})`);
  s.check('redaction: card number masked', spans.length > 0 && spans.every((x) => spanTag(x, 'payment.card') === '****'), spanTag(sp || {}, 'payment.card'));
  s.info('redaction summary attribute', `redaction.masked.count=${spanTag(sp || {}, 'redaction.masked.count')}`);
  const plain = await c.logsql(`_time:1h "sk_live_secret"`, 10);
  s.check('no secret anywhere in the account logs', plain.length === 0, plain.length);

  const logs = await poll(() => c.logsql(`_time:1h service.name:="${svc}" "tw-col-outage"`, 1000), (r) => r.length >= 40, { timeout: 180000 });
  s.check('outage: all 40 log records sent while the endpoint was down arrived after it came back', logs.length === 40, `${logs.length} of 40`);
  s.check('outage: no duplicates (records 0..39 once)', new Set(logs.map((r) => r._msg.match(/record (\d+)/)?.[1])).size === 40);
  await shots(c, 'collector-pipeline', [
    { path: `/traces?service=${encodeURIComponent(svc)}&range=1h`, wait: svc, settle: 4000, name: 'traces-sampled' },
    { path: `/traces/${errs[0]?.trace_id}?range=1h`, wait: 'Waterfall', settle: 3000, name: 'trace-redacted' },
    { path: `/logs?q=${encodeURIComponent(`service.name:="${svc}"`)}&range=1h`, settle: 8000, name: 'logs-after-outage' },
  ]);
});
