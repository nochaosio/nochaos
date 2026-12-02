// Events > SQL console: read-only SQL over oop.events (the tenant's ClickHouse).
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { sendEvents } from '../_data.mjs';

const run = `qasql-${CFG.runId}`;
const SPEC = {
  title: 'Events > SQL console',
  objetivo: 'Verify SQL aggregations over JSON fields of the events, nested paths, blocking of writes and of system tables, and the 1000-row limit.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment'],
  passos: ['Send the 21 events of Events > Event explorer with `run=qasql-<RUN>`', 'POST `/api/events/sql` with an aggregation by event_type and the sum of `body.amount`', 'Nested path `body.customer.country`', 'INSERT, DROP, `system.users`, `numbers(100000)` and an empty query', 'Open `/events?tab=sql`, run the query from the screen and crop the result'],
  entrada: "`SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = 'qasql-<RUN>' GROUP BY event_type ORDER BY event_type`",
  esperado: ['checkout.completed n=10 revenue=550; payment.failed revenue=399.6', 'country BR 4, US 6', 'INSERT/DROP/system refused with 400', '1000 rows and `truncated=true`', 'empty query 400', 'Screen runs the query and shows the rows'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t } = await sendEvents(f, c, key, run);
  const sql = (query) => c.post('/api/events/sql', { query });
  const Q = `SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = '${run}' GROUP BY event_type ORDER BY event_type`;
  const agg = await until(async () => { const r = await sql(Q); const by = Object.fromEntries((r.json?.rows || []).map((x) => [x.event_type, x])); return { done: Number(by[t('checkout.completed')]?.n) === 10 && Number(by[t('payment.failed')]?.n) === 4, by, r }; }, { timeout: 180000 });
  f.check('aggregation: checkout n=10, revenue=550', Number(agg.by?.[t('checkout.completed')]?.revenue) === 550, JSON.stringify(agg.by?.[t('checkout.completed')]));
  f.check('aggregation: payment.failed revenue 399.6', Math.abs(Number(agg.by?.[t('payment.failed')]?.revenue) - 399.6) < 1e-6, agg.by?.[t('payment.failed')]?.revenue);
  f.check('response has columns and statistics', Array.isArray(agg.r?.json?.columns) && agg.r.json.elapsed_ms >= 0);
  const nested = await sql(`SELECT toString(body.customer.country) AS country, count() AS n FROM oop.events WHERE toString(body.run) = '${run}' AND event_type = '${t('checkout.completed')}' GROUP BY country ORDER BY country`);
  f.check('nested path: BR 4, US 6', (nested.json?.rows || []).map((r) => `${r.country}${r.n}`).join(',') === 'BR4,US6', JSON.stringify(nested.json?.rows));
  for (const [nm, qq] of [['INSERT', "INSERT INTO oop.events (event_type) VALUES ('x')"], ['DROP', 'DROP TABLE oop.events'], ['system.users', 'SELECT name FROM system.users'], ['empty', '   ']]) {
    const r = await sql(qq); f.check(`${nm} refused (400)`, r.status === 400, `HTTP ${r.status} ${String(r.json?.error || '').slice(0, 80)}`);
  }
  const big = await sql('SELECT number FROM numbers(100000)');
  f.check('1000-row limit with truncated', big.json?.rows?.length === 1000 && big.json?.truncated === true, `${big.json?.rows?.length} ${big.json?.truncated}`);
  const { page } = await f.browser();
  // From the screen: type the query in the editor and run it.
  const runSql = async (p) => {
    const ed = await p.$('#main textarea, #main [contenteditable=true], #main .cm-content');
    if (!ed) return;
    await ed.click(); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.keyboard.press('Backspace');
    await p.keyboard.type(`SELECT event_type, count() AS n FROM oop.events WHERE toString(body.run) = '${run}' GROUP BY event_type ORDER BY event_type`);
    await p.evaluate(() => [...document.querySelectorAll('#main button')].find((b) => /^run/i.test(b.innerText.trim()))?.click());
    await new Promise((r) => setTimeout(r, 3000));
  };
  await f.screen('/events?tab=sql&range=15m', { label: 'SQL console', before: runSql, expect: [t('user.signup')],
    crops: [{ name: 'sql-result', text: 'Results', caption: 'Result of the query run from the screen' }, { name: 'sql-editor', text: 'Query', caption: 'SQL editor' }] });
});
