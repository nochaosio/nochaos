// Logs > Log explorer, scenario 03: a line with a trace_id leads to the trace (phone: "View trace").
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, logs, randHex, until } from '../../../lib/data.mjs';

const web = name('front'); const api = name('pagamentos');
await scenario(import.meta.url, {
  title: 'Logs > Log explorer: log with trace_id opens the trace',
  objetivo: 'From the error log line the person reaches the trace of the request with one tap (logs -> traces correlation, basic in Datadog/New Relic).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send 3 requests `front -> pagamentos` (traces)', 'Send 1 ERROR line with the trace_id of the 1st request and 2 INFO lines with no trace', 'Open the explorer filtered by `pagamentos`', 'Tap the error line', 'Check the fields (trace_id) and tap "View trace"'],
  entrada: '- ERROR `cartao recusado pedido 4242` with `trace_id` = trace of the 1st request\n- 2 x INFO `pedido criado N` with no trace',
  esperado: ['Expanded line shows `trace_id` equal to the one sent', '"View trace" button only on the line with a trace', 'URL `/traces/<trace_id>` and the trace page shows the pagamentos service'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const built = await traffic(f, c, key, { caller: web, callee: api, requests: requests(3, { op: '/pagar', durMs: 40, startAgoMs: 90000, spreadMs: 1000 }) });
  const tid = built.traceIds[0];
  await logs(f, c, key, { 'service.name': api }, [
    { body: 'cartao recusado pedido 4242', severity: 'ERROR', agoMs: 89000, traceId: tid, spanId: randHex(16) },
    { body: 'pedido criado 1', severity: 'INFO', agoMs: 85000 }, { body: 'pedido criado 2', severity: 'INFO', agoMs: 84000 },
  ]);
  const lg = await until(async () => { const r = await c.logsql(`_time:15m service.name:="${api}"`); return { done: r.length >= 3, r }; }, { timeout: 180000 });
  const errRow = (lg.r || []).find((x) => /cartao/.test(x._msg));
  f.check('API: error line keeps the trace_id', errRow?.trace_id === tid, `${errRow?.trace_id} (expected ${tid})`);
  const tr = await until(async () => { const r = await c.get(`/api/traces/${tid}`); return { done: r.status === 200 && r.text.includes(api), st: r.status }; }, { timeout: 180000, every: 5000 });
  f.check('API: trace available', tr.done, `HTTP ${tr.st}`);
  const t = await f.desk(`/logs?q=${encodeURIComponent(`service.name:="${api}"`)}&range=15m`, { mobile: true });
  await t.see(['cartao recusado', 'pedido criado'], { timeout: 45000 });
  const viewBefore = await t.page.$$eval('#main a', (as) => as.filter((a) => /View trace/.test(a.innerText)).length);
  f.ui('no "View trace" before opening the line', viewBefore === 0, `${viewBefore}`);
  const tap = (re) => t.page.evaluate((src) => { const b = [...document.querySelectorAll('#main .mx-log-head')].find((x) => new RegExp(src).test(x.innerText)); b?.click(); return !!b; }, re);
  f.ui('tapping an INFO line with no trace expands it', await tap('pedido criado'));
  await new Promise((r) => setTimeout(r, 800));
  const viewInfo = await t.page.$$eval('#main a', (as) => as.filter((a) => /View trace/.test(a.innerText)).length);
  f.ui('line with no trace does not offer "View trace"', viewInfo === 0, `${viewInfo}`);
  const open = await tap('cartao recusado');
  await new Promise((r) => setTimeout(r, 800));
  f.ui('tapping the error line expands the fields', open);
  await t.see(['trace_id', tid], { label: 'fields show the trace_id sent' });
  await t.shot('linha-com-trace', { selector: '#main .mx-log.open' }, 'Error line expanded, with trace_id and "View trace"');
  await t.click('View trace', { within: '#main' });
  t.expectUrl(new RegExp(`/traces/${tid}`));
  await t.see(api, { timeout: 45000, label: 'trace page shows the pagamentos service' });
  await t.shot('trace', { selector: '#main' , maxHeight: 900 }, 'Trace opened from the log');
  t.clean();
});
