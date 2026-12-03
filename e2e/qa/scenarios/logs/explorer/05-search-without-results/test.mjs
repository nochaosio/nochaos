// Logs > Log explorer, scenario 05: a query that matches nothing explains the empty result (phone and desktop).
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { seeFrame, showGrafana } from '../../_data.mjs';

const nada = name('nada-existe');
await scenario(import.meta.url, {
  title: 'Logs > Log explorer: search with no results',
  objetivo: 'A query with no results makes it clear that nothing matched (and does not look like an error or endless loading), in both explorers; and an invalid query shows the error.',
  pre: ['Account `e2e-tests` with a session'],
  passos: ['Open `/logs?q=service.name:="qa-s-<RUN>-nada-existe"&range=15m` on the phone', 'Check the empty state', 'Type an invalid LogsQL query `service.name:=` and press Enter', 'Open the same URL on desktop, switch the explorer to Grafana and check it'],
  entrada: '- service that never sent logs: `qa-s-<RUN>-nada-existe`\n- invalid query `service.name:=(`',
  esperado: ['Phone: "No logs match" and "No logs in the range."', 'Invalid query: visible error message', 'Desktop: Grafana shows "No data"/"No logs"'],
}, async (f) => {
  await f.signIn();
  const q = `service.name:="${nada}"`;
  const t = await f.desk(`/logs?q=${encodeURIComponent(q)}&range=15m`, { mobile: true });
  await t.see(['No logs match', 'No logs in the range'], { timeout: 45000 });
  f.ui('no lines in the list', (await t.rows('#main .mx-logs > li')) === 0);
  await t.shot('vazio-celular', { selector: '#main .mx', maxHeight: 700 }, 'Empty state on the phone');
  await t.type('textarea[aria-label="Query"]', 'service.name:=(', { enter: true });
  await new Promise((r) => setTimeout(r, 2500));
  const err = await t.page.$eval('#main .form-error', (e) => e.innerText).catch(() => '');
  f.ui('invalid query shows an error', err.trim().length > 0, err.slice(0, 200));
  await t.shot('consulta-invalida', { selector: '#main .mx', maxHeight: 700 }, 'Invalid LogsQL query');
  await t.open(`/logs?q=${encodeURIComponent(q)}&range=15m`, { mobile: false });
  await showGrafana(t);
  await seeFrame(f, t.page, [/no data|no logs/i], { timeout: 60000, label: 'embedded Grafana says there is no data' });
  await t.shot('vazio-desktop', { selector: '#main iframe', maxHeight: 600 }, 'Empty state in the embedded Grafana');
  t.clean();
});
