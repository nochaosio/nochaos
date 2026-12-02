// Events > Event explorer, scenario 04: the SQL tab runs an aggregation with exact counts.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendEvents } from '../../_data.mjs';

const run = name('evsql');
await scenario(import.meta.url, {
  title: 'Events > Event explorer: SQL console with exact count',
  objetivo: 'In the SQL tab a person writes an aggregation over the events, runs it with Run (or Ctrl+Enter) and sees rows, columns and the "N rows" summary with the exact numbers.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 21 events with `run=qa-s-<RUN>-evsql`', 'Open Events and click the "SQL" tab', 'Write the count and revenue per type query', 'Click "Run"', 'Check the table and the summary'],
  entrada: "`SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = '<run>' GROUP BY event_type ORDER BY event_type`",
  esperado: ['URL `tab=sql`', '4 rows: checkout 10 / 550, deploy 1 / 0, payment 4 / 399.6, signup 6 / 0', 'header with columns event_type, n, revenue'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t: ty } = await sendEvents(f, c, key, run);
  const Q = `SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = '${run}' GROUP BY event_type ORDER BY event_type`;
  const api = await until(async () => { const r = await c.post('/api/events/sql', { query: Q }); return { done: (r.json?.rows || []).reduce((n, x) => n + Number(x.n), 0) >= 21, r }; }, { timeout: 180000 });
  f.check('API: 4 types adding up to 21', api.done && api.r.json.rows.length === 4, JSON.stringify(api.r?.json?.rows));
  const t = await f.desk('/events?range=15m');
  await t.click('SQL', { within: '#main .tabs' });
  t.expectUrl(/tab=sql/);
  await t.type('#main textarea', Q);
  await t.click('Run', { within: '#main' });
  await t.see(['4 rows', ty('user.signup')], { timeout: 30000 });
  const rows = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => [...x.cells].map((c) => c.innerText.trim())));
  const by = Object.fromEntries(rows.map((r) => [r[0], r.slice(1)]));
  f.ui('checkout: 10 and 550', by[ty('checkout.completed')]?.[0] === '10' && Number(by[ty('checkout.completed')]?.[1]) === 550, JSON.stringify(by[ty('checkout.completed')]));
  f.ui('payment.failed: 4 and 399.6', by[ty('payment.failed')]?.[0] === '4' && Math.abs(Number(by[ty('payment.failed')]?.[1]) - 399.6) < 1e-6, JSON.stringify(by[ty('payment.failed')]));
  f.ui('signup 6, deploy 1', by[ty('user.signup')]?.[0] === '6' && by[ty('deploy.finished')]?.[0] === '1', JSON.stringify(rows.map((r) => r.slice(0, 2))));
  const head = await t.page.$$eval('#main table thead th', (xs) => xs.map((x) => x.innerText.split(/\s/)[0]));
  f.ui('columns event_type, n, revenue', head.join(',').toLowerCase() === 'event_type,n,revenue', head.join(','));
  await t.shot('sql-resultado', { text: 'Results' }, 'Aggregation result');
  // Ctrl+Enter runs it too.
  await t.type('#main textarea', `SELECT count() AS total FROM oop.events WHERE toString(body.run) = '${run}'`);
  await t.page.keyboard.down('Control'); await t.page.keyboard.press('Enter'); await t.page.keyboard.up('Control');
  await t.see(/(^|\s)1 rows,/, { timeout: 20000, label: 'Ctrl+Enter runs the query (1 rows)' });
  const total = await t.page.$eval('#main table tbody tr td', (e) => e.innerText.trim()).catch(() => '');
  f.ui('total = 21', total === '21', total);
  t.clean();
});
