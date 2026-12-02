// Logs > Log patterns, scenario 05: service filter through the selector and a search with no results.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, waitPatterns } from '../../_data.mjs';

const svc = name('lpsvc');
await scenario(import.meta.url, {
  title: 'Logs > Log patterns: filter by service and search with no results',
  objetivo: 'The service selector keeps only the templates of the chosen service, a search that matches nothing explains the empty result, and clearing the search brings everything back.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-lpsvc`', 'Open Log patterns, search for the service, choose it in the "Service" selector', 'Clear the search: only the templates of the service remain', 'Type `zzz-<RUN>` in the search'],
  entrada: '- `qa-s-<RUN>-lpsvc`, 3 templates',
  esperado: ['Selector with the service: 3 rows, all from the service', 'Search `zzz`: "No pattern matches these filters" and no rows'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const w = await waitPatterns(c, svc, { until });
  f.check('API: 3 templates', w.ps.length === 3, `${w.ps.length}`);
  const t = await f.desk('/log-patterns?range=15m');
  await t.type('Search templates or services', svc);
  await t.see('cache miss', { timeout: 30000 });
  await t.select('select[aria-label="Service"]', svc);
  await t.type('Search templates or services', '');
  await new Promise((r) => setTimeout(r, 2000));
  const svcs = await t.page.$$eval('#main table tbody tr td:nth-child(2)', (xs) => xs.map((x) => x.innerText.trim().split('\n')[0]));
  f.ui('service selector: 3 rows, all from the service', svcs.length === 3 && svcs.every((s) => s === svc), svcs.join(','));
  await t.shot('por-servico', { selector: '#main table' }, 'Filter through the service selector');
  const run = svc.replace(/-lpsvc$/, '');
  await t.type('Search templates or services', `zzz-${run}`);
  await t.see('No pattern matches these filters');
  f.ui('no rows', (await t.rows()) === 0);
  await t.shot('sem-resultado', { text: 'No pattern matches' }, 'Search with no results explains the empty result');
  t.clean();
});
