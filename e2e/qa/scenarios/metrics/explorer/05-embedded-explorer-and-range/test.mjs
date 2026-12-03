// Metrics > Metrics explorer, scenario 05: desktop, the embedded Grafana receives the query and the range.
import { scenario } from '../../../lib/scenario.mjs';
import { sendMetrics, metric, seeFrame, frameSrc, showGrafana } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Metrics explorer: embedded explorer and range change',
  objetivo: 'On desktop, a `/metrics?q=` link with the explorer switched to Grafana (Native / Grafana) shows the embedded Grafana with the query and the result already in place; changing the range in the portal changes the explorer range.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Desktop 1440 px'],
  passos: ['Send the gauge with 2 queues', 'Open `/metrics?q=qa_s_<RUN>_fila_tamanho&range=15m`', 'Switch the explorer to Grafana', 'Check the iframe (query, now-15m) and the `emails`/`sms` series in the legend', 'Pick "Past 1 hour" in the range picker'],
  entrada: '- gauge with label `queue` = emails / sms',
  esperado: ['iframe with the query and `now-15m`', 'Grafana legend shows emails and sms', '`range=1h` in the URL and `now-1h` in the iframe'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendMetrics(f, c, key);
  const nm = metric('fila_tamanho');
  const t = await f.desk(`/metrics?q=${nm}&range=15m`);
  await t.see('Metrics explorer');
  await showGrafana(t);
  let src = await frameSrc(t.page);
  f.ui('iframe with the query and now-15m', src.includes(nm) && src.includes('now-15m'), src.replace(/.*panes=/, '').slice(0, 200));
  await seeFrame(f, t.page, ['emails', 'sms'], { timeout: 60000, label: 'explorer legend shows the 2 queues' });
  await t.shot('metrics-embutido', { selector: '#main iframe', maxHeight: 700 }, 'Embedded Grafana with the gauge');
  await t.click('Past 15 minutes', { within: '#main', label: 'open the range picker' });
  await t.click('Past 1 hour', { label: 'pick "Past 1 hour"' });
  t.expectUrl(/range=1h/);
  src = await frameSrc(t.page);
  f.ui('iframe reloads with now-1h and the same query', src.includes('now-1h') && src.includes(nm), src.replace(/.*panes=/, '').slice(0, 200));
  t.clean();
});
