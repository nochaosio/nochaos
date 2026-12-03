// Overview, scenario 04: the environment and period pickers change the URL, the picker label and the
// data; an environment without traffic explains the empty state.
import { scenario, sleep } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../lib/data.mjs';
import { ENV, envPicker, kpis, picker, count } from '../_data.mjs';

const web = name('bff'); const api = name('agenda');
await scenario(import.meta.url, {
  title: 'Overview: environment and period filters',
  objetivo: 'As in Datadog/New Relic, the environment filter and the period picker stay in the URL (shareable link), change what is counted, and an environment with no data says so instead of showing bare zeros.',
  pre: ['Account signed in as admin', 'Key in the scenario environment `QA_ENV` (default `qa-scn`)'],
  passos: ['Send 20 requests `bff -> agenda`', 'Open `/?range=15m` (all environments)', 'Open the environment checklist in the top bar ("All environments") and tick `<QA_ENV>`', 'Check the URL, the picker label and Active services against the environment API', 'Open the "Time range" picker and choose "Past 1 hour"', 'Open `/?env=qa-vazio&range=15m`'],
  entrada: '- `qa-s-<RUN>-agenda`: 20 x `GET /horarios`, 25 ms, no errors\n- Nonexistent environment for the empty state: `qa-vazio`',
  esperado: ['After ticking the environment: URL with `env=<QA_ENV>`, top bar picker "Environments: <QA_ENV>", Active services = environment API', 'After "Past 1 hour": URL with `range=1h` and picker "Past 1 hour"', '`qa-vazio`: "No services reporting in this range" in the strip and in the table'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(20, { op: '/horarios', durMs: 25, startAgoMs: 100000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 20 });
  const t = await f.desk('/?range=15m');
  f.ui('picker starts at "All environments"', (await envPicker(t.page)) === 'Environments: All environments', await envPicker(t.page));
  await t.click('All environments', { within: 'header.waybar', label: 'open the environment checklist in the top bar' });
  await t.click(ENV, { exact: true, label: `tick ${ENV}` });
  await t.press('Escape');
  t.expectUrl(new RegExp(`env=${ENV}(&|$)`));
  f.ui(`picker now shows ${ENV}`, (await envPicker(t.page)) === `Environments: ${ENV}`, await envPicker(t.page));
  await sleep(2000);
  const ov = (await c.get(`/api/red/overview?range=15m&env=${ENV}`)).json?.current || {};
  const k = await kpis(t.page);
  f.ui('Active services equals the environment API', k['Active services'] === count(ov.services || 0), `screen ${k['Active services']} / API ${ov.services}`);
  await t.click('Time range', { within: '#main' });
  await t.click('Past 1 hour');
  t.expectUrl(/range=1h/);
  t.expectUrl(new RegExp(`env=${ENV}`), 'the environment stays in the URL after changing the period');
  f.ui('period picker shows "Past 1 hour"', (await picker(t.page, 'Time range')) === 'Time range: Past 1 hour', await picker(t.page, 'Time range'));
  await t.shot('filtros', { selector: 'header.waybar' }, `Filters applied: ${ENV}, last hour`);
  await t.open('/?env=qa-vazio&range=15m');
  await t.see('No services reporting in this range', { label: 'environment without data explains the empty state' });
  const v = await kpis(t.page);
  f.ui('environment without data: Active services 0', v['Active services'] === '0', JSON.stringify(v));
  await t.shot('vazio', { text: 'No services reporting in this range' }, 'Environment without data');
  t.clean();
});
