// Metrics > Metrics explorer, scenario 03: sum by (label) aggregation over a counter.
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, instant } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: sum by label',
  objetivo: 'PromQL aggregations work in the explorer: `sum by (route)` gives one series per route and `sum` a single one, with exact values; a syntax error is explained.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send the cumulative counter `qa.s_<RUN>.pedidos` with routes /api/a (0..1800) and /api/b (0..900)', 'Query `sum by (route) (last_over_time(qa_s_<RUN>_pedidos_total[5m]))`', 'Query `sum(last_over_time(...))`', 'Query `sum by (route (` (invalid syntax)'],
  entrada: '- `/api/a`: 0, 300, ..., 1800\n- `/api/b`: 0, 150, ..., 900',
  esperado: ['sum by route: 2 series (API 1800 and 900)', 'sum: 1 series (API 2700)', 'invalid syntax: error message'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const nm = metric('pedidos_total');
  const by = Object.fromEntries((await instant(c, `sum by (route) (last_over_time(${nm}[5m]))`)).map((x) => [x.m.route, x.v]));
  f.check('API: /api/a 1800, /api/b 900', by['/api/a'] === 1800 && by['/api/b'] === 900, JSON.stringify(by));
  const tot = await instant(c, `sum(last_over_time(${nm}[5m]))`);
  f.check('API: sum 2700', tot[0]?.v === 2700, JSON.stringify(tot));
  const t = await f.desk('/metrics?range=15m', { mobile: true });
  await t.type('textarea[aria-label="Query"]', `sum by (route) (last_over_time(${nm}[5m]))`, { enter: true });
  await t.see('2 series', { timeout: 30000, label: 'sum by (route): 2 series' });
  await t.shot('soma-por-rota', { selector: '#main .mx', maxHeight: 800 }, 'sum by (route): one series per route');
  await t.type('textarea[aria-label="Query"]', `sum(last_over_time(${nm}[5m]))`, { enter: true });
  await t.see('1 series', { timeout: 30000, label: 'sum: 1 series' });
  await t.type('textarea[aria-label="Query"]', `sum by (route (${nm}`, { enter: true });
  await new Promise((r) => setTimeout(r, 2500));
  const err = await t.page.$eval('#main .form-error', (e) => e.innerText).catch(() => '');
  f.ui('invalid syntax shows an error', err.trim().length > 0, err.slice(0, 200));
  await t.shot('sintaxe-invalida', { selector: '#main .mx', maxHeight: 600 }, 'Invalid PromQL');
  // The 400 from the invalid query is expected.
  t.state.failed.splice(0, Infinity, ...t.state.failed.filter((x) => !/^400 GET \/api\/query\/metrics/.test(x)));
  t.state.errors.splice(0, Infinity, ...t.state.errors.filter((x) => !/status of 400/.test(x)));
  t.clean();
});
