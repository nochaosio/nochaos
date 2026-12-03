// Logs > Log explorer, scenario 04: desktop, the embedded Grafana receives the portal's query and range.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, seeFrame, frameSrc, showGrafana } from '../../_data.mjs';

const svc = name('grafana');
await scenario(import.meta.url, {
  title: 'Logs > Log explorer: embedded explorer and range change',
  objetivo: 'On desktop the Native / Grafana switch shows the embedded Grafana: a link with `?q=` opens already filtered, shows the lines, and changing the range in the portal selector changes the URL and the explorer range.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Desktop 1440 px'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-grafana`', 'Open `/logs?q=service.name:="<svc>" AND "cache miss"&range=15m`', 'Switch the explorer to Grafana', 'Check the iframe: query and the `cache miss` lines', 'Open the "Past 15 minutes" selector and choose "Past 1 hour"', 'Check URL `range=1h` and the iframe with `now-1h`'],
  entrada: '- 5 x `cache miss for key product:70N` (WARN) among the 50 lines',
  esperado: ['iframe with `now-15m` and the query', '`cache miss for key product` lines in the explorer', 'After the change: `range=1h` in the URL and `now-1h` in the iframe, same query'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const q = `service.name:="${svc}" AND "cache miss"`;
  const r = await until(async () => { const x = await c.logsql(`_time:15m ${q}`); return { done: x.length >= 5, n: x.length }; }, { timeout: 180000 });
  f.check('API: 5 cache miss lines', r.n === 5, `${r.n}`);
  const t = await f.desk(`/logs?q=${encodeURIComponent(q)}&range=15m`);
  await t.see('Log explorer');
  await showGrafana(t);
  let src = await frameSrc(t.page);
  f.ui('Grafana iframe with the query and now-15m', src.includes(svc) && src.includes('cache miss') && src.includes('now-15m'), src.replace(/.*panes=/, '').slice(0, 200));
  await seeFrame(f, t.page, ['cache miss for key product'], { timeout: 60000 });
  await t.shot('explorer-15m', { selector: '#main iframe', maxHeight: 700 }, 'Embedded Grafana with the cache miss lines (15 min)');
  await t.click('Past 15 minutes', { within: '#main', label: 'open the range selector' });
  await t.click('Past 1 hour', { label: 'choose "Past 1 hour"' });
  t.expectUrl(/range=1h/);
  src = await frameSrc(t.page);
  f.ui('iframe reloads with now-1h and the same query', src.includes('now-1h') && src.includes('cache miss'), src.replace(/.*panes=/, '').slice(0, 200));
  await seeFrame(f, t.page, ['cache miss for key product'], { timeout: 60000, label: 'lines remain in the explorer at 1 h' });
  const open = await t.page.$eval('#main a[title="Open in new tab"]', (a) => decodeURIComponent(a.href)).catch(() => '');
  f.ui('"Open in new tab" leads to Grafana with the same query', open.includes('/grafana/explore') && open.includes('cache miss'), open.slice(0, 120));
  t.clean();
});
