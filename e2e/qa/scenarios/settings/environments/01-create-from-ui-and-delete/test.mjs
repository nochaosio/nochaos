// Settings > Environments, scenario 01: create from the UI, see it in the environment picker, see the limit when the install sets one, and delete from the UI.
import { limit } from '../../../../../lib/oop.mjs';
import { scenario } from '../../../lib/scenario.mjs';
import { envName, clickInRow } from '../../_data.mjs';

const env = envName();
await scenario(import.meta.url, {
  title: 'Settings > Environments: create an environment from the UI, use it in the picker and delete it',
  objetivo: 'The admin creates "staging" without leaving the page, finds the environment in the picker of the data pages, understands when the install's environment limit is reached and deletes the empty environment.',
  pre: ['An account with at least one free environment slot (no limit by default)', 'Run alone when the install sets a limit (competes for the slot with the API keys scenarios)'],
  passos: ['Open Settings > Environments', 'Type `qa-s-env-<RUN>` in "e.g. staging" and click "Create environment"', 'Check the new row (and, with a limit, the counter and the warning with the field disabled)', 'Open APM > Deployments and the "Environment" picker', 'Go back and delete with the row trash button (confirm)'],
  entrada: '- Environment `qa-s-env-<RUN>`',
  esperado: ['New row with 0 active keys', 'With a limit: the counter and "Environment limit of this installation reached", field disabled', 'Environment listed in the environment picker', 'After deleting: gone from the table and the API'],
}, async (f) => {
  const c = await f.signIn();
  const before = (await c.get('/api/environments')).json || [];
  const max = limit(c.me, 'max_environments');
  if (before.length >= max) { f.block(`no free environment slot (${before.map((e) => e.name).join(', ')})`); return; }
  f.onCleanup(() => c.del(`/api/environments/${env}`));
  const t = await f.desk('/environments');
  if (max !== Infinity) await t.see(`${before.length} of ${max}`, { label: `counter "${before.length} of ${max}" before` });
  await t.type('e.g. staging', env);
  await t.click('Create environment', { within: '#main' });
  await t.see(env, { label: 'new environment appears in the table' });
  const row = ((await c.get('/api/environments')).json || []).find((e) => e.name === env);
  f.check('API lists the environment with 0 keys', row && row.active_keys === 0, JSON.stringify(row));
  const n = before.length + 1;
  if (max !== Infinity) await t.see(`${n} of ${max}`, { label: `counter "${n} of ${max}"` });
  if (n >= max) {
    await t.see('Environment limit of this installation reached');
    const dis = await t.page.evaluate(() => document.querySelector('#main input[placeholder="e.g. staging"]')?.disabled);
    f.ui('name field disabled at the limit', dis === true);
    await t.shot('limite', { text: 'New environment' }, 'Environment limit: field disabled and warning');
  }
  await t.shot('lista', { text: 'Your environments' }, 'New environment in the list');
  await t.open('/deployments');
  await t.click('Environment', { within: '#main', label: 'open the "Environment" picker' });
  const inPicker = await t.page.evaluate((e) => [...document.querySelectorAll('[role=menu] button, .popover button')].some((b) => b.innerText.trim() === e), env);
  f.ui('new environment in the environment picker', inPicker);
  if (inPicker) {
    await t.click(env, { exact: true, label: 'pick the environment in the picker' });
    t.expectUrl(new RegExp(`env=${env}`), 'URL carries env=<environment>');
  }
  await t.open('/environments');
  await clickInRow(f, t.page, env, 'Delete', { label: 'delete with the trash button (confirming)' });
  await t.notSee(env, { label: 'environment disappears from the table' });
  f.check('API no longer lists the environment', !((await c.get('/api/environments')).json || []).some((e) => e.name === env));
  if (max !== Infinity) await t.see(`${before.length} of ${max}`, { label: 'counter goes back' });
  t.clean();
});
