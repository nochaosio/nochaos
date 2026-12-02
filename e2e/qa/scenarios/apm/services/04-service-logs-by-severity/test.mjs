// APM > Services, scenario 04: in the service detail, logs filter by severity and by text.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService, logs, until } from '../../../lib/data.mjs';

const web = name('portal'); const api = name('estoque');
await scenario(import.meta.url, {
  title: 'APM > Services: service logs by severity and text',
  objetivo: 'In the service detail, the logs card shows the service own lines, and the Errors/Warnings buttons and the text search really filter.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `portal -> estoque` traffic and 9 estoque log lines (5 INFO, 3 WARN, 1 ERROR)', 'Open `/services/<estoque>` and click the "Logs" tab', 'Click "Errors"', 'Click "Warnings"', 'Click "All levels" and type `sku-777` in "Text in the message"'],
  entrada: '- INFO `reserva ok sku-<i>` x5\n- WARN `estoque baixo sku-777` x3\n- ERROR `falha ao gravar reserva: deadlock` x1',
  esperado: ['Errors: only the deadlock line', 'Warnings: the estoque baixo lines, without the deadlock', 'Text `sku-777`: only the 3 estoque baixo lines'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(10, { op: '/reservas', durMs: 30, startAgoMs: 120000, spreadMs: 1000 }) });
  const res = { 'service.name': api, 'service.version': '1.0.0' };
  await logs(f, c, key, res, [
    ...Array.from({ length: 5 }, (_, i) => ({ body: `reserva ok sku-${100 + i}`, severity: 'INFO', agoMs: 60000 - i * 1000 })),
    ...Array.from({ length: 3 }, (_, i) => ({ body: 'estoque baixo sku-777', severity: 'WARN', agoMs: 50000 - i * 1000 })),
    { body: 'falha ao gravar reserva: deadlock', severity: 'ERROR', agoMs: 40000 },
  ]);
  await waitService(c, api, { calls: 10 });
  const seen = await until(async () => { const r = await c.get(`/api/red/services/${encodeURIComponent(api)}/logs?range=15m`); const n = (r.json?.logs || []).length; return { done: n >= 9, n, r }; }, { timeout: 180000 });
  f.check('logs API: 9 estoque lines', seen.done, `${seen.n} lines (HTTP ${seen.r?.status})`);
  const t = await f.desk(`/services/${api}?range=15m`);
  await t.click('Logs', { exact: true, within: 'nav.tabs' });
  t.expectUrl(/tab=logs/);
  await t.see('reserva ok', { timeout: 60000, label: 'Logs tab shows the service lines' });
  await t.click('Errors', { exact: true, within: '#main .segmented' });
  await t.see('deadlock'); await t.notSee('estoque baixo', { label: 'Errors hides the WARN lines' });
  await t.shot('logs-errors', { text: 'deadlock' }, 'Errors filter: only the deadlock line');
  await t.click('Warnings', { exact: true, within: '#main .segmented' });
  await t.see('estoque baixo'); await t.notSee('deadlock', { label: 'Warnings hides the ERROR line' });
  await t.click('All levels', { exact: true, within: '#main .segmented' });
  await t.type('Text in the message', 'sku-777');
  await t.see('estoque baixo'); await t.notSee('reserva ok', { label: 'text search hides the other lines' });
  await t.shot('logs-texto', { text: 'estoque baixo' }, 'Text search sku-777');
  t.clean();
});
