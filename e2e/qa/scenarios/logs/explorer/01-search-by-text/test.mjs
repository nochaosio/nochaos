// Logs > Log explorer, scenario 01: text search in the explorer (phone: the portal draws the explorer).
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs } from '../../_data.mjs';

const svc = name('logs');
await scenario(import.meta.url, {
  title: 'Logs > Log explorer: search by text',
  objetivo: 'Someone looking for an error types the text in the query and the explorer shows only the lines that contain it, with the count in the volume and the query in the URL (shareable).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px (the portal\'s own explorer; on desktop it is the embedded Grafana)'],
  passos: ['Send 50 known lines to `qa-s-<RUN>-logs`', 'Open `/logs?q=service.name:="<svc>"&range=15m` on the phone', 'Check "50 logs" in the volume', 'Type `service.name:="<svc>" AND "timeout after"` in the query and press Enter', 'Check lines, volume and URL'],
  entrada: '- 30 x `user 10NN logged in from 10.1.x.y` (INFO)\n- 15 x `payment 500NN failed: timeout after NNN ms` (ERROR)\n- 5 x `cache miss for key product:70N` (WARN)',
  esperado: ['Before: 50 logs', 'After: 15 lines, all payment ones, volume "15 logs"', 'URL with `q=` containing `timeout after`', 'LogsQL through the API also counts 15'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const sel = `_time:15m service.name:="${svc}"`;
  const all = await until(async () => { const r = await c.logsql(sel); return { done: r.length >= 50, n: r.length }; }, { timeout: 180000 });
  f.check('API: 50 lines of the service', all.n === 50, `${all.n}`);
  const n15 = (await c.logsql(`${sel} "timeout after"`)).length;
  f.check('API: "timeout after" = 15', n15 === 15, `${n15}`);
  const t = await f.desk(`/logs?q=${encodeURIComponent(`service.name:="${svc}"`)}&range=15m`, { mobile: true });
  await t.see(['50 logs', 'logged in'], { timeout: 45000, label: 'volume shows 50 logs and the lines' });
  await t.type('textarea[aria-label="Query"]', `service.name:="${svc}" AND "timeout after"`, { enter: true });
  await t.see('15 logs', { label: 'volume changes to 15 logs' });
  await t.notSee('logged in', { label: 'login lines disappear' });
  const n = await t.rows('#main .mx-logs > li');
  f.ui('list shows 15 lines', n === 15, `${n} lines`);
  const txt = await t.text();
  f.ui('all lines are payment lines', (txt.match(/timeout after/g) || []).length === 15, `${(txt.match(/timeout after/g) || []).length} occurrences`);
  t.expectUrl(/q=.*timeout(\+| )after/);
  await t.shot('busca-texto', { selector: '#main .mx' , maxHeight: 900 }, 'Search "timeout after": 15 lines');
  t.clean();
});
