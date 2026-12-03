// Settings > Environments, scenario 02: the field normalizes what is typed, refuses an invalid name and explains a repeated name.
import { limit } from '../../../../../lib/oop.mjs';
import { scenario } from '../../../lib/scenario.mjs';
import { envName, buttonState } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Environments: environment name validation',
  objetivo: 'Names become `deployment.environment.name`: the page should guide (lowercase, digits, hyphen), block an invalid name before sending and explain a repeated name without breaking.',
  pre: ['Account `e2e-tests` with at least 1 free environment slot'],
  passos: ['Type `Staging Env` and read the field', 'Type `1abc` and check the button', 'Type `production` (already exists) and click Create', 'Click the `staging` suggestion and check the field (without creating)', 'API: `POST /api/environments {"name":"Not Valid!"}`'],
  entrada: '- `Staging Env`, `1abc`, `production`, `Not Valid!`',
  esperado: ['`Staging Env` becomes `staging-env`', '`1abc`: button disabled', '`production`: "already exists" error on the page, nothing created', 'Suggestion fills the field', 'API 400'],
}, async (f) => {
  const c = await f.signIn();
  const before = (await c.get('/api/environments')).json || [];
  if (before.length >= limit(c.me, 'max_environments')) { f.block('no free environment slot: the form is disabled'); return; }
  const t = await f.desk('/environments');
  const val = () => t.page.evaluate(() => document.querySelector('#main input[placeholder="e.g. staging"]').value);
  await t.type('e.g. staging', 'Staging Env');
  f.ui('`Staging Env` normalized to `staging-env`', (await val()) === 'staging-env', await val());
  await t.type('e.g. staging', '1abc');
  f.ui('`1abc` (starts with a digit): button disabled', (await buttonState(t.page, 'Create environment'))?.disabled === true);
  await t.type('e.g. staging', 'production');
  await t.click('Create environment', { within: '#main' });
  await t.see(/already exists/i, { label: 'repeated name: error explained on the page' });
  await t.shot('repetido', { text: 'Environments' , container: '#main' }, 'Repeated name explained');
  // Other runs create/delete their own qa-* environments in the same account: compare only the names this scenario typed.
  const after = ((await c.get('/api/environments')).json || []).map((e) => e.name);
  const mine = ['production', 'staging-env', '1abc', 'staging'].map((n) => `${n}: ${after.filter((x) => x === n).length} (was ${before.filter((e) => e.name === n).length})`);
  f.check('no environment created', ['production', 'staging-env', '1abc', 'staging'].every((n) => after.filter((x) => x === n).length === before.filter((e) => e.name === n).length), mine.join('; '));
  if (!before.some((e) => e.name === 'staging')) {
    await t.click('staging', { within: '#main', exact: true });
    f.ui('`staging` suggestion fills the field', (await val()) === 'staging', await val());
  }
  const r = await c.post('/api/environments', { name: 'Not Valid!' });
  f.check('API refuses `Not Valid!` (400)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  const st = t.state.failed.filter((x) => !/409 POST \/api\/environments/.test(x));
  t.state.failed.length = 0; t.state.failed.push(...st);
  t.state.errors.splice(0, t.state.errors.length, ...t.state.errors.filter((e) => !/409/.test(e)));
  t.clean();
});
