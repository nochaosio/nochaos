// APM > Errors, scenario 01: identical exceptions become one group with the exact count; numbers in the message
// are normalized (3 different SKUs = 1 group); KPIs match the filter.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitGroups, kpis, groupRows } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Errors: error groups with the exact count',
  objetivo: 'Like Datadog/Sentry Error Tracking: identical occurrences are grouped, variable ids and numbers do not split the group, and the count matches what happened.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> api` `POST /api/pay`: 6 x `PaymentDeclined: card declined by issuer`, 3 x `InventoryError: sku <n> out of stock` with n = 101, 202, 303, and 11 without errors', 'Open APM > Errors', 'Type the api name in "Filter by service, type or message"', 'Check the rows and the KPIs'],
  entrada: '- `qa-s-<RUN>-api`, `POST /api/pay`\n- 6 x `PaymentDeclined` / `card declined by issuer`\n- 3 x `InventoryError` / `sku 101 out of stock`, `sku 202 ...`, `sku 303 ...`\n- 11 x success',
  esperado: ['API: exactly 2 groups (PaymentDeclined 6, InventoryError 3)', 'Page: 2 rows, PaymentDeclined with 6 on top (most frequent first), InventoryError with 3', 'Filtered KPIs: Error groups 2, Occurrences in range 9, Affected services 1'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(6, { op: '/api/pay', method: 'POST', errors: 6, errorType: 'PaymentDeclined', errorMessage: 'card declined by issuer', startAgoMs: 120000, spreadMs: 2000 }),
    ...[101, 202, 303].map((n, i) => ({ op: '/api/pay', method: 'POST', error: true, errorType: 'InventoryError', errorMessage: `sku ${n} out of stock`, durMs: 40, agoMs: 100000 + i * 2000 })),
    ...requests(11, { op: '/api/pay', method: 'POST', startAgoMs: 90000, spreadMs: 2000 }),
  ] });
  const g = await waitGroups(c, api, { PaymentDeclined: 6, InventoryError: 3 });
  f.check('API: PaymentDeclined with 6', g.by.PaymentDeclined?.in_range === 6, `${g.by.PaymentDeclined?.in_range}`);
  f.check('API: InventoryError with 3 (3 SKUs normalized into one group)', g.by.InventoryError?.in_range === 3, `${g.by.InventoryError?.in_range} (${g.by.InventoryError?.message})`);
  f.check('API: exactly 2 api groups', g.gs.length === 2, `${g.gs.length}: ${g.gs.map((x) => `${x.type}/${x.message}`).join('; ')}`);
  const t = await f.desk('/errors?range=1h');
  await t.type('Filter by service', api);
  await t.see(['PaymentDeclined', 'InventoryError']);
  const rows = await groupRows(t);
  f.ui('2 rows', rows.length === 2, `${rows.length}`);
  f.ui('1st row: PaymentDeclined with 6 (most frequent first)', rows[0]?.type === 'PaymentDeclined' && rows[0]?.count === '6', JSON.stringify(rows[0]));
  f.ui('2nd row: InventoryError with 3', rows[1]?.type === 'InventoryError' && rows[1]?.count === '3', JSON.stringify(rows[1]));
  f.info('normalized InventoryError message', rows[1]?.message || '');
  const k = await kpis(t);
  f.ui('KPIs: Error groups 2, Occurrences 9, Affected services 1', k['Error groups'] === '2' && k['Occurrences in range'] === '9' && k['Affected services'] === '1', JSON.stringify(k));
  await t.shot('grupos', { selector: '#main table' }, 'The 2 api groups: PaymentDeclined 6 and InventoryError 3');
  t.clean();
});
