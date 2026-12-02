// Overview, scenario 04: the environment and period pickers change the URL, the picker label and the
// data; an environment without traffic explains the empty state.
import { scenario, sleep } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../lib/data.mjs';
import { kpis, picker, count } from '../_data.mjs';

const web = name('bff'); const api = name('agenda');
await scenario(import.meta.url, {
  title: 'Overview: environment and period filters',
  objetivo: 'As in Datadog/New Relic, the environment filter and the period picker stay in the URL (shareable link), change what is counted, and an environment with no data says so instead of showing bare zeros.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 20 requests `bff -> agenda`', 'Open `/?range=15m` (all environments)', 'Open the "Environment" picker and choose `qa-scn`', 'Check the URL, the picker label and Active services against the environment API', 'Open the "Time range" picker and choose "Past 1 hour"', 'Open `/?env=qa-vazio&range=15m`'],
  entrada: '- `qa-s-<RUN>-agenda`: 20 x `GET /horarios`, 25 ms, no errors\n- Nonexistent environment for the empty state: `qa-vazio`',
  esperado: ['After choosing qa-scn: URL with `env=qa-scn`, picker "Environment: qa-scn", Active services = environment API', 'After "Past 1 hour": URL with `range=1h` and picker "Past 1 hour"', '`qa-vazio`: "No services reporting in this range" in the strip and in the table'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(20, { op: '/horarios', durMs: 25, startAgoMs: 100000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 20 });
  const t = await f.desk('/?range=15m');
  f.ui('picker starts at "All environments"', (await picker(t.page, 'Environment')) === 'Environment: All environments', await picker(t.page, 'Environment'));
  await t.click('Environment', { within: '#main' });
  await t.click('qa-scn', { exact: true });
  t.expectUrl(/env=qa-scn/);
  f.ui('picker now shows qa-scn', (await picker(t.page, 'Environment')) === 'Environment: qa-scn', await picker(t.page, 'Environment'));
  await sleep(2000);
  const ov = (await c.get('/api/red/overview?range=15m&env=qa-scn')).json?.current || {};
  const k = await kpis(t.page);
  f.ui('Active services equals the qa-scn environment API', k['Active services'] === count(ov.services || 0), `screen ${k['Active services']} / API ${ov.services}`);
  await t.click('Time range', { within: '#main' });
  await t.click('Past 1 hour');
  t.expectUrl(/range=1h/);
  t.expectUrl(/env=qa-scn/, 'the environment stays in the URL after changing the period');
  f.ui('period picker shows "Past 1 hour"', (await picker(t.page, 'Time range')) === 'Time range: Past 1 hour', await picker(t.page, 'Time range'));
  await t.shot('filtros', { selector: '#main .page-toolbar, #main header' }, 'Filters applied: qa-scn, last hour');
  await t.open('/?env=qa-vazio&range=15m');
  await t.see('No services reporting in this range', { label: 'environment without data explains the empty state' });
  const v = await kpis(t.page);
  f.ui('environment without data: Active services 0', v['Active services'] === '0', JSON.stringify(v));
  await t.shot('vazio', { text: 'No services reporting in this range' }, 'Environment without data');
  t.clean();
});
