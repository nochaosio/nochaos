// Metrics > Metrics explorer, scenario 04: the OTLP unit becomes a name suffix and autocomplete offers the name.
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, instant } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: unit in the name and autocomplete',
  objetivo: 'Whoever sent `payload.tamanho` in `By` has to find the Prometheus name (`_bytes`): the query autocomplete lists the right name, the name without the suffix has no data, and the counter gets `_total`.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send `qa.s_<RUN>.payload.tamanho` (By, 2048) and the counter `qa.s_<RUN>.pedidos`', 'Open Metrics explorer on the phone', 'Check the query autocomplete options (datalist)', 'Query the name without suffix `qa_s_<RUN>_payload_tamanho`', 'Query `qa_s_<RUN>_payload_tamanho_bytes`'],
  entrada: '- gauge `By` = 2048\n- cumulative sum `{request}`',
  esperado: ['autocomplete includes `..._payload_tamanho_bytes` and `..._pedidos_total`', 'without suffix: "No data"', '`_bytes`: 1 series (API 2048)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const bytes = metric('payload_tamanho_bytes');
  const v = await instant(c, `last_over_time(${bytes}[5m])`);
  f.check('API: _bytes = 2048', v[0]?.v === 2048, JSON.stringify(v));
  const t = await f.desk('/metrics?range=15m', { mobile: true });
  await t.see('Result', { timeout: 30000 });
  let opts = [];
  for (let i = 0; i < 20 && !opts.includes(bytes); i++) { opts = await t.page.$$eval('#mx-metric-names option', (xs) => xs.map((o) => o.value)); if (!opts.includes(bytes)) await new Promise((r) => setTimeout(r, 1500)); }
  f.ui('autocomplete offers the name with _bytes', opts.includes(bytes), `${opts.length} names`);
  f.ui('autocomplete offers the counter with _total', opts.includes(metric('pedidos_total')), metric('pedidos_total'));
  await t.type('textarea[aria-label="Query"]', metric('payload_tamanho'), { enter: true });
  await t.see('No data for this query', { timeout: 30000, label: 'name without the unit suffix: no data' });
  await t.type('textarea[aria-label="Query"]', bytes, { enter: true });
  await t.see('1 series', { timeout: 30000, label: 'name with _bytes: 1 series' });
  await t.shot('unidade-bytes', { selector: '#main .mx', maxHeight: 800 }, 'Metric in By queried as _bytes');
  f.info('gap', 'the phone explorer does not show the unit on the axis (formatUnit("short")); Datadog/New Relic show the metric unit');
  t.clean();
});
