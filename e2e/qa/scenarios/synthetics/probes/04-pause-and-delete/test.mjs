// Synthetics > Probes, scenario 04: pause a probe from the list, check it in the "Paused"
// filter and in the detail, and delete it from the detail with confirmation.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { acceptDialogs, apiProbe, clickInRow, findProbe, OK_URL, rowButton } from '../../_data.mjs';

const probe = name('pausar');
await scenario(import.meta.url, {
  title: 'Synthetics > Probes: pause and delete a probe',
  objetivo: 'During a maintenance window the user pauses the probe (to avoid false alerts) and later, if it is no longer needed, deletes it with confirmation; the old probe link has to say it does not exist.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on', 'Probe `qa-s-<RUN>-pausar` created through the API'],
  passos: ['Open Synthetics > Probes and filter by name', 'Click Pause (clock) on the row', 'Click the "Paused" filter', 'Open the probe', 'Click "Delete" and confirm', 'Open the probe URL again'],
  entrada: `- probe: \`${OK_URL}\`, \`http_2xx\`, 1 min`,
  esperado: ['After Pause: "Run now" disabled, the button becomes Resume, API enabled=false', '"Paused": the row shows up', 'Detail: "Paused" badge and "Paused: no checks run until you resume it"', 'Delete asks for confirmation, goes back to /probes and the API answers 404', 'Old URL: "This probe does not exist"'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  const p = await apiProbe(f, c, { name: probe, target: OK_URL });
  const t = await f.desk('/probes');
  const dialogs = acceptDialogs(t.page);
  await t.type('Name, target or label', probe);
  await t.see(probe);
  await clickInRow(f, t.page, probe, 'Pause', { label: 'click Pause on the row' });
  await new Promise((r) => setTimeout(r, 1500));
  const run = await rowButton(t.page, probe, 'Run now'); const res = await rowButton(t.page, probe, 'Resume');
  f.ui('"Run now" disabled and the button becomes "Resume"', run.disabled === true && res.exists, JSON.stringify({ run, res }));
  f.check('API: enabled=false', (await findProbe(c, probe))?.enabled === false);
  await t.click('Paused', { within: '#main .segmented', exact: true });
  await t.see(probe, { label: '"Paused" filter: the row shows up' });
  await t.shot('pausado', { selector: '#main table' }, 'Paused probe in the Paused filter');
  await t.clickRow(probe);
  await t.see(['Paused: no checks run until you resume it', 'Resume']);
  await t.click('Delete', { within: '#main', exact: true });
  await t.page.waitForFunction(() => location.pathname === '/probes', { timeout: 15000 }).catch(() => {});
  f.ui('Delete asked for confirmation', dialogs.some((m) => m.includes(probe)), dialogs.join(' | '));
  f.ui('goes back to /probes', new URL(t.page.url()).pathname === '/probes', t.page.url());
  f.check('API: GET of the deleted probe answers 404', (await c.get(`/api/probes/${p.id}`)).status === 404);
  await t.open(`/probes/${p.id}`);
  await t.see('This probe does not exist');
  await t.shot('nao-existe', { text: 'This probe does not exist' }, 'URL of a deleted probe');
  t.clean('during the scenario (the 404 of the deleted probe is expected)');
});
