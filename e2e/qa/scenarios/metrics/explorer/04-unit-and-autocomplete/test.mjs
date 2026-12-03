// Metrics > Metrics explorer, scenario 04: the OTLP unit becomes a name suffix and autocomplete offers the name.
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, instant, runQuery, suggestions } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: unit in the name and autocomplete',
  objetivo: 'Whoever sent `payload.tamanho` in `By` has to find the Prometheus name (`_bytes`): the query autocomplete lists the right name, the name without the suffix has no data, and the counter gets `_total`.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send `qa.s_<RUN>.payload.tamanho` (By, 2048) and the counter `qa.s_<RUN>.pedidos`', 'Open Metrics explorer on the phone', 'Type the run prefix into the query box and check the suggestion list', 'Query the name without suffix `qa_s_<RUN>_payload_tamanho`', 'Query `qa_s_<RUN>_payload_tamanho_bytes`'],
  entrada: '- gauge `By` = 2048\n- cumulative sum `{request}`',
  esperado: ['autocomplete includes `..._payload_tamanho_bytes` and `..._pedidos_total`', 'without suffix: "No data"', '`_bytes`: 1 series (API 2048)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const bytes = metric('payload_tamanho_bytes');
  const v = await instant(c, `last_over_time(${bytes}[5m])`);
  f.check('API: _bytes = 2048', v[0]?.v === 2048, JSON.stringify(v));
  const t = await f.desk('/metrics?range=15m', { mobile: true });
  await t.see('Graph', { timeout: 30000 });
  // The query box suggests metric names as you type: type the run's prefix and read the list.
  const opts = await suggestions(t, metric(''));
  f.ui('autocomplete offers the name with _bytes', opts.includes(bytes), `${opts.length} names: ${opts.join(', ').slice(0, 200)}`);
  f.ui('autocomplete offers the counter with _total', opts.includes(metric('pedidos_total')), metric('pedidos_total'));
  await runQuery(t, metric('payload_tamanho'));
  await t.see('No data for this query', { timeout: 30000, label: 'name without the unit suffix: no data' });
  await runQuery(t, bytes);
  await t.see('1 series', { timeout: 30000, label: 'name with _bytes: 1 series' });
  await t.shot('unidade-bytes', { selector: '#main .mx', maxHeight: 800 }, 'Metric in By queried as _bytes');
  f.info('gap', 'the phone explorer does not show the unit on the axis (formatUnit("short")); Datadog/New Relic show the metric unit');
  t.clean();
});
