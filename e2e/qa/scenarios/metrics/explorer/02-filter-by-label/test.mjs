// Metrics > Metrics explorer, scenario 02: a label filter leaves one series with the right value.
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, instant } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: filter by label',
  objetivo: 'A label selector `{queue="sms"}` narrows the result to one series; resource labels (`service_name`, `cloud_region`) filter too.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send the gauge with 2 queues', 'Open Metrics explorer on the phone', 'Query `qa_s_<RUN>_fila_tamanho{queue="sms"}`', 'Query `qa_s_<RUN>_fila_tamanho{cloud_region="sa-east-1"}`', 'Query `qa_s_<RUN>_fila_tamanho{queue="nao-existe"}`'],
  entrada: '- emails 10..16, sms 4; resource `cloud.region=sa-east-1`',
  esperado: ['`queue="sms"`: 1 series (API value 4)', '`cloud_region`: 2 series', 'nonexistent label: "No data for this query in the range."'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const nm = metric('fila_tamanho');
  const sms = await instant(c, `last_over_time(${nm}{queue="sms"}[5m])`);
  f.check('API: queue=sms 1 series = 4', sms.length === 1 && sms[0].v === 4, JSON.stringify(sms));
  const t = await f.desk('/metrics?range=15m', { mobile: true });
  const run = async (q, want, label) => {
    await t.type('textarea[aria-label="Query"]', q, { enter: true });
    await t.see(want, { timeout: 30000, label });
  };
  await run(`${nm}{queue="sms"}`, '1 series', 'queue="sms": 1 series');
  t.expectUrl(/queue="sms"/);
  await t.shot('rotulo-sms', { selector: '#main .mx', maxHeight: 800 }, 'Filter queue="sms": 1 series');
  await run(`${nm}{cloud_region="sa-east-1"}`, '2 series', 'resource label cloud_region: 2 series');
  await run(`${nm}{queue="nao-existe"}`, 'No data for this query', 'label with no series: "No data"');
  t.clean();
});
