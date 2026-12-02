// Metrics > Metrics explorer, scenario 01: query a sent gauge by name (phone: the portal's explorer).
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, instant } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: query a metric by name',
  objetivo: 'Whoever knows the metric name types it and sees its series, with the query in the URL; the number of series matches what was sent.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px (on desktop it is the embedded Grafana)'],
  passos: ['Send the gauge `qa.s_<RUN>.fila.tamanho` with 2 series (queue=emails 10..16, queue=sms 4)', 'Open Metrics explorer on the phone', 'Type `qa_s_<RUN>_fila_tamanho` and press Enter', 'Check "2 series", the chart and the URL'],
  entrada: '- gauge `{item}`, 7 points every 30 s; emails last 16, sms 4',
  esperado: ['Result "2 series"', 'URL `q=qa_s_<RUN>_fila_tamanho`', 'API: emails 16, sms 4'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const nm = metric('fila_tamanho');
  const v = Object.fromEntries((await instant(c, `last_over_time(${nm}[5m])`)).map((x) => [x.m.queue, x.v]));
  f.check('API: emails 16, sms 4', v.emails === 16 && v.sms === 4, JSON.stringify(v));
  const t = await f.desk('/metrics?range=15m', { mobile: true });
  await t.see('Result', { timeout: 30000 });
  await t.type('textarea[aria-label="Query"]', nm, { enter: true });
  await t.see('2 series', { timeout: 30000, label: 'result shows 2 series' });
  t.expectUrl(new RegExp(`q=${nm}`));
  const svg = await t.page.$$eval('#main .mx canvas, #main .mx svg', (x) => x.length);
  f.ui('chart drawn', svg > 0, `${svg} elements`);
  await t.notSee('No data for this query', { label: 'no "No data"' });
  await t.shot('metrica-nome', { selector: '#main .mx', maxHeight: 800 }, 'Gauge queried by name: 2 series');
  t.clean();
});
