// Settings > API keys, scenario 03: the "All environments" filter of the Keys card filters the list, goes into the URL and survives a reload.
import { scenario } from '../../../lib/scenario.mjs';
import { envName, reactSelect } from '../../_data.mjs';

const env = envName();
await scenario(import.meta.url, {
  title: 'Settings > API keys: filter the key list by environment',
  objetivo: 'With many keys in many environments the admin filters by environment; the filter stays in the URL (shareable link) and the new key form already has it selected when coming from Environments.',
  pre: ['Account `e2e-tests` with 1 free environment slot', 'Run alone'],
  passos: ['API: create `qa-s-env-<RUN>` with 2 keys', 'Open API keys, pick the environment in the Keys card filter', 'Count the rows and check the URL', 'Reload', 'Go back to "All environments"', 'In Environments, click "+ API key" on the environment row'],
  entrada: '- Environment `qa-s-env-<RUN>`, 2 keys',
  esperado: ['Only the 2 keys of the environment', 'URL `?environment=qa-s-env-<RUN>`, kept after reloading', '"All environments" removes the parameter and shows the others', '"+ API key" opens the form with the environment selected'],
}, async (f) => {
  const c = await f.signIn();
  const cr = await c.post('/api/environments', { name: env });
  if (cr.status === 409) { f.block(`no free environment slot: ${cr.json?.error}`); return; }
  f.onCleanup(async () => {
    for (const k of ((await c.get('/api/tokens')).json || []).filter((x) => x.environment === env && !x.revoked_at)) await c.del(`/api/tokens/${k.id}`);
    await c.del(`/api/environments/${env}`);
  });
  for (let i = 0; i < 2; i++) await c.post('/api/tokens', { environment: env });
  const t = await f.desk('/api-keys');
  const all = await t.rows();
  await reactSelect(f, t.page, { has: 'All environments', value: env, label: 'Keys card filter: pick the environment' });
  const n = await t.rows();
  const tags = await t.page.evaluate(() => [...document.querySelectorAll('#main tbody tr td:nth-child(2)')].map((x) => x.innerText.trim()));
  f.ui('only the 2 keys of the environment', n === 2 && tags.every((x) => x === env), `${n} rows (${[...new Set(tags)].join(', ')}); before ${all}`);
  t.expectUrl(new RegExp(`environment=${env}`));
  await t.page.reload({ waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 1500));
  f.ui('filter kept after reloading', (await t.rows()) === 2 && t.page.url().includes(`environment=${env}`), `${await t.rows()} rows`);
  await t.shot('filtrado', { text: 'Keys', container: 'section' }, 'List filtered by environment');
  await reactSelect(f, t.page, { has: 'All environments', value: '', label: 'go back to All environments' }).catch(() => {});
  f.ui('"All environments" brings back the full list and removes the parameter', (await t.rows()) === all && !t.page.url().includes('environment='), `${await t.rows()} rows; ${t.url().search}`);
  await t.open('/environments');
  await t.page.evaluate((e) => [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(e))?.querySelector('a.btn')?.click(), env);
  await new Promise((r) => setTimeout(r, 1500));
  const formEnv = await t.page.evaluate(() => document.querySelector('#main form select')?.value);
  f.ui('"+ API key" opens the form with the environment already selected', formEnv === env, `${formEnv}; ${t.url().pathname}${t.url().search}`);
  t.clean();
});
