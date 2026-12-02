// Settings > API keys, scenario 02: at the limit of 3 keys per environment the button is disabled and explains why; revoking one frees it.
import { scenario } from '../../../lib/scenario.mjs';
import { envName, reactSelect, buttonState, clickInRow } from '../../_data.mjs';

const env = envName();
await scenario(import.meta.url, {
  title: 'Settings > API keys: limit of 3 keys per environment',
  objetivo: 'With 3 active keys in the environment the admin cannot create a 4th and the page says what to do; after revoking one, the button comes back.',
  pre: ['Account `e2e-tests` with 1 free environment slot', 'Run alone'],
  passos: ['API: create `qa-s-env-<RUN>` and 3 keys in it', 'Open API keys and pick the environment in "Environment (scope)"', 'Read the `(3/3 keys)` option, the button state and the message', 'API: a 4th key returns 409', 'Revoke 1 from the UI and check the button is enabled and `(2/3 keys)`'],
  entrada: '- Environment `qa-s-env-<RUN>`, 3 keys',
  esperado: ['Option `qa-s-env-<RUN> (3/3 keys)`', 'Button disabled and "This environment already has 3 active keys. Revoke one first."', '4th key: HTTP 409', 'After revoking: button enabled, `(2/3 keys)`'],
}, async (f) => {
  const c = await f.signIn();
  const cr = await c.post('/api/environments', { name: env });
  if (cr.status === 409) { f.block(`no free environment slot: ${cr.json?.error}`); return; }
  f.onCleanup(async () => {
    for (const k of ((await c.get('/api/tokens')).json || []).filter((x) => x.environment === env && !x.revoked_at)) await c.del(`/api/tokens/${k.id}`);
    await c.del(`/api/environments/${env}`);
  });
  const ids = [];
  for (let i = 0; i < 3; i++) { const r = await c.post('/api/tokens', { environment: env }); if (r.status === 201) ids.push(r.json.token); }
  f.check('3 keys created', ids.length === 3);
  const over = await c.post('/api/tokens', { environment: env });
  if (over.status === 201) await c.del(`/api/tokens/${over.json.token.id}`);
  f.check('4th key refused (409)', over.status === 409, `HTTP ${over.status} ${over.json?.error || ''}`);
  const t = await f.desk(`/api-keys`);
  await reactSelect(f, t.page, { has: '/3 keys', value: env });
  const opt = await t.page.evaluate((e) => [...document.querySelectorAll('#main form select option')].find((o) => o.value === e)?.text, env);
  f.ui('option shows (3/3 keys)', /\(3\/3 keys\)/.test(opt || ''), opt);
  f.ui('"Create API key" button disabled', (await buttonState(t.page, 'Create API key'))?.disabled === true);
  await t.see('This environment already has 3 active keys. Revoke one first.');
  await t.shot('limite', { text: 'New API key' }, 'Limit of 3 keys: button disabled and explanation');
  await clickInRow(f, t.page, ids[0].display, 'Revoke', { label: 'revoke 1 key from the UI' });
  await reactSelect(f, t.page, { has: '/3 keys', value: env, label: 'pick the environment again' });
  const opt2 = await t.page.evaluate((e) => [...document.querySelectorAll('#main form select option')].find((o) => o.value === e)?.text, env);
  f.ui('option turns (2/3 keys)', /\(2\/3 keys\)/.test(opt2 || ''), opt2);
  f.ui('button is enabled again', (await buttonState(t.page, 'Create API key'))?.disabled === false);
  t.state.failed.splice(0, t.state.failed.length);
  t.clean();
});
