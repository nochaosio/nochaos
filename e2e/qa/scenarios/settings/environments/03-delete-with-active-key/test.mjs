// Settings > Environments, scenario 03: an environment with an active key cannot be deleted; the page says why and leads to the keys.
import { scenario } from '../../../lib/scenario.mjs';
import { envName, rowButton, clickInRow } from '../../_data.mjs';

const env = envName();
await scenario(import.meta.url, {
  title: 'Settings > Environments: deleting an environment with an active key is refused',
  objetivo: 'Deleting an environment that still receives data would break ingestion: the page should block it, explain ("revoke its API keys first") and lead to the keys; after revoking, deleting works.',
  pre: ['Account `e2e-tests` with 1 free environment slot', 'Run alone (creates its own environment and key)'],
  passos: ['API: create `qa-s-env-<RUN>` and 1 key in it', 'Open Environments: check "1" active key and the trash button disabled with a hint', 'API: `DELETE /api/environments/<env>` must return 409', 'Click the "1" in the keys column: goes to API keys filtered', 'Revoke the key, go back and delete from the UI'],
  entrada: '- Environment `qa-s-env-<RUN>` with 1 key',
  esperado: ['Trash button disabled, title "Revoke its API keys first"', 'API 409 with a reason', 'Link leads to `/api-keys?environment=<env>`', 'Without a key: deleting from the UI works'],
}, async (f) => {
  const c = await f.signIn();
  const cr = await c.post('/api/environments', { name: env });
  if (cr.status === 409) { f.block(`no free environment slot: ${cr.json?.error}`); return; }
  f.check('environment created (201)', cr.status === 201, `HTTP ${cr.status}`);
  f.onCleanup(() => c.del(`/api/environments/${env}`));
  const k = await c.post('/api/tokens', { environment: env });
  const kid = k.json?.token?.id;
  f.onCleanup(() => kid && c.del(`/api/tokens/${kid}`));
  f.check('key created in the environment', k.status === 201);
  const t = await f.desk('/environments');
  await t.see(env);
  const b = await rowButton(t.page, env, 'Revoke');
  f.ui('trash button disabled with an explanation', b?.disabled === true && /revoke its api keys/i.test(b.title), JSON.stringify(b));
  const d = await c.del(`/api/environments/${env}`);
  f.check('API refuses to delete (409) with a reason', d.status === 409 && !!d.json?.error, `HTTP ${d.status} ${d.json?.error || ''}`);
  await t.shot('bloqueado', { text: 'Your environments' }, 'Environment with 1 key: trash button disabled');
  await t.page.evaluate((e) => [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(e))?.querySelector('td.num a')?.click(), env);
  await new Promise((r) => setTimeout(r, 1500));
  t.expectUrl(new RegExp(`/api-keys\\?environment=${env}`), 'count link leads to the environment keys');
  await c.del(`/api/tokens/${kid}`);
  await t.open('/environments');
  await clickInRow(f, t.page, env, 'Delete', { label: 'without a key: delete from the UI' });
  await t.notSee(env);
  f.check('API no longer lists the environment', !((await c.get('/api/environments')).json || []).some((e) => e.name === env));
  t.clean();
});
