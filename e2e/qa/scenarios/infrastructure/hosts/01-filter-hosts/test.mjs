// Infrastructure > Hosts, scenario 01: the "Filter by host, OS or environment" field filters
// by name and by operating system, and the KPIs follow the filter.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { kpi, sendHosts, waitHosts } from '../../_data.mjs';

const web = name('web'); const db = name('db');
const run = web.replace(/-web$/, '');
await scenario(import.meta.url, {
  title: 'Infrastructure > Hosts: filter hosts by name and by operating system',
  objetivo: 'Someone with a large fleet finds a server by typing part of its name or OS; the list and the KPIs react to the filter, and a filter with no results says so (like the Datadog Infrastructure List).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send hostmetrics for `web` (linux) and `db` (windows)', 'Open Infrastructure > Hosts', 'Type `<RUN>` in the filter', 'Type the full name of `db`', 'Type `windows`', 'Type `zzz-<RUN>`'],
  entrada: '- `qa-s-<RUN>-web`: linux, CPU 0.25, memory 0.6, disk 0.42\n- `qa-s-<RUN>-db`: windows, CPU 0.40, memory 0.5, disk 0.42',
  esperado: ['With `<RUN>`: 2 rows and KPI "Hosts reporting" 2 / 2', 'With the db name: 1 row, KPI 1 / 1, web disappears', 'With `windows`: db shows, web does not', 'With `zzz-<RUN>`: no rows and a message explaining the empty list'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendHosts(f, c, key, { [web]: { cpu: 0.25, mem: 0.6 }, [db]: { cpu: 0.4, mem: 0.5, os: 'windows' } });
  const by = await waitHosts(c, [web, db]);
  f.check('API: both hosts listed, db with os windows', by[web]?.os === 'linux' && by[db]?.os === 'windows', `${by[web]?.os} / ${by[db]?.os}`);
  const t = await f.desk('/infrastructure/hosts?range=15m');
  await t.type('Filter by host', run);
  await t.see([web, db]);
  f.ui('filter by RUN: 2 rows', (await t.rows()) === 2, `${await t.rows()} rows`);
  const k2 = await kpi(t.page, 'Hosts reporting');
  f.ui('KPI "Hosts reporting" = 2 / 2 with the filter', k2 === '2 / 2', k2);
  await t.shot('filtro-run', { selector: '#main table' }, 'Filter by RUN: the 2 hosts of the scenario');
  await t.type('Filter by host', db);
  f.ui('filter by db name: 1 row', (await t.rows()) === 1, `${await t.rows()} rows`);
  await t.notSee(web, { label: 'web disappears when filtering by db' });
  const k1 = await kpi(t.page, 'Hosts reporting');
  f.ui('KPI follows the filter: 1 / 1', k1 === '1 / 1', k1);
  const cpu = await kpi(t.page, 'Average CPU');
  f.ui('KPI "Average CPU" = 40% (db only)', cpu === '40%', cpu);
  await t.type('Filter by host', 'windows');
  await t.see(db, { label: 'filter by OS: db (windows) shows' });
  await t.notSee(web, { label: 'filter by OS: web (linux) does not show' });
  await t.type('Filter by host', `zzz-${run}`);
  f.ui('filter with no results: no rows', (await t.rows()) === 0, `${await t.rows()} rows`);
  const tx = await t.text();
  const explained = /no host(s)? match|nothing matches|no results/i.test(tx);
  f.uxc('filter with no results: message explaining the empty list', explained, explained ? '' : 'table shows only the header');
  if (!explained) f.bug({ sev: 'low', title: 'Hosts: filter with no results leaves the table empty with no message', detail: 'With a filter that matches no host, the table shows only the header; APM > Services says "No service matches the filter". Cause: Infrastructure.jsx (Hosts) only handles `data.length === 0`, not `rows.length === 0`.' });
  await t.shot('filtro-vazio', { selector: '#main section:has(table)' }, 'Filter with no results');
  t.clean();
});
