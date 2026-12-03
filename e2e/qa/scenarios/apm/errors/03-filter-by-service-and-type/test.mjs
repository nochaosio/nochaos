// APM > Errors, scenario 03: the filter field separates groups by service, by type and by message;
// a filter with no results should say it is the filter, not that there are no errors.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitGroups, groupRows } from '../_data.mjs';

const web = name('web'); const pag = name('pag'); const est = name('est');
await scenario(import.meta.url, {
  title: 'APM > Errors: filter groups by service, type and message',
  objetivo: 'With errors from several services, the filter must isolate the service, the type or part of the message, and explain when nothing matches.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> pag` with 3 x `CardError: expired card` and `web -> est` with 2 x `StockError: warehouse offline` and 2 x `TimeoutError: carrier api timeout`', 'Open APM > Errors', 'Filter by the `est` name', 'Filter by the RUN and then by `expired card`', 'Filter by `zzz-<RUN>`'],
  entrada: '- `qa-s-<RUN>-pag`: 3 x `CardError` / `expired card`\n- `qa-s-<RUN>-est`: 2 x `StockError` / `warehouse offline`, 2 x `TimeoutError` / `carrier api timeout`',
  esperado: ['Filter `est`: 2 rows (StockError, TimeoutError), all from est', 'Filter RUN: 3 rows', 'Filter `expired card`+RUN: only CardError with 3', 'Filter with no results: empty table and a message that mentions the filter'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: pag, requests: requests(3, { op: '/pay', method: 'POST', errors: 3, errorType: 'CardError', errorMessage: 'expired card', startAgoMs: 120000, spreadMs: 2000 }) }, 'pag traffic');
  await traffic(f, c, key, { caller: web, callee: est, requests: [
    ...requests(2, { op: '/stock', errors: 2, errorType: 'StockError', errorMessage: 'warehouse offline', startAgoMs: 110000, spreadMs: 2000 }),
    ...requests(2, { op: '/ship', errors: 2, errorType: 'TimeoutError', errorMessage: 'carrier api timeout', startAgoMs: 100000, spreadMs: 2000 }),
  ] }, 'est traffic');
  const a = await waitGroups(c, pag, { CardError: 3 }); const b = await waitGroups(c, est, { StockError: 2, TimeoutError: 2 });
  f.check('API: pag groups (CardError 3) and est groups (StockError 2, TimeoutError 2)', a.done && b.done, `${a.gs.length} + ${b.gs.length} groups`);
  const t = await f.desk('/errors?range=1h');
  await t.type('Filter by service', est);
  let r = await groupRows(t);
  f.ui('filter est: 2 rows, all from est', r.length === 2 && r.every((x) => x.service === est), r.map((x) => `${x.type}@${x.service}`).join(', '));
  f.ui('filter est: StockError and TimeoutError', ['StockError', 'TimeoutError'].every((ty) => r.some((x) => x.type === ty)), r.map((x) => x.type).join(', '));
  const run = web.replace(/-web$/, '');
  await t.type('Filter by service', run);
  r = await groupRows(t);
  const callee = r.filter((x) => x.service === pag || x.service === est);
  f.ui('filter RUN: the 3 pag and est groups', callee.length === 3, `${callee.length} (${r.length} rows in total)`);
  f.info('groups of the web caller (CLIENT spans with error status)', r.filter((x) => x.service === web).map((x) => `${x.type}: ${x.message} (${x.count})`).join('; ') || 'none');
  await t.type('Filter by service', 'expired card');
  r = (await groupRows(t)).filter((x) => x.service?.startsWith(run));
  f.ui('filter "expired card": only the pag CardError with 3', r.length === 1 && r[0].type === 'CardError' && r[0].count === '3', JSON.stringify(r));
  await t.shot('filtro-mensagem', { selector: '#main table' }, 'Filter by part of the message: expired card');
  f.uxc('filter stays in the URL (shareable link)', /[?&]q=/.test(t.page.url()), decodeURIComponent(t.page.url()).replace(/^https?:\/\/[^/]+/, ''));
  await t.type('Filter by service', `zzz-${run}`);
  f.ui('filter with no results: no rows', (await t.rows()) === 0);
  const tx = await t.text();
  const saysFilter = /match|filter/i.test(tx.split('Error groups').slice(-1)[0] || '');
  f.uxc('empty-by-filter explains it is the filter', saysFilter, saysFilter ? '' : 'shows "No errors in this range" even though there are groups in the period');
  if (!saysFilter && /No errors in this range/.test(tx)) f.bug({ sev: 'low', title: 'Errors: a filter with no results says "No errors in this range"', detail: 'With groups in the period, typing a filter that matches nothing shows the same "there are no errors" empty state, instead of "no group matches the filter" (Services says "No service matches the filter"). Cause: Errors.jsx uses a single Empty for rows.length === 0, without telling empty data apart from the filter.' });
  await t.shot('filtro-vazio', { text: 'No error group matches' }, 'Filter with no results');
  t.clean();
});
