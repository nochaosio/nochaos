// Settings > Environments: create from the screen, plan limit, data separated by environment, delete.
import { CFG, ingest, limit, until } from '../../../../lib/oop.mjs';
import { apiKey } from '../../../../lib/oop.mjs';
import { Feature, open, clickText, typeInto } from '../../lib/qa.mjs';
import { send, requests } from '../../apm/_send.mjs';

const env = `qa-env-${CFG.runId}`.slice(0, 32);
const svc = `qa-envsvc-${CFG.runId}`;
const SPEC = {
  title: 'Settings > Environments',
  objetivo: 'Verify environment creation from the screen, name validation, the plan limit (Pro: 3), that data sent with one environment key shows only in that environment, and deletion.',
  pre: ['Account `e2e-tests` (Pro, 3 environments): `production` and `qa-feat` already exist during the run'],
  passos: ['On `/environments`, type `qa-env-<RUN>` and click "Create environment"', 'Try to create another one (should hit the limit) and an invalid name through the API', 'Create a key in the new environment and send 10 requests', 'Check `/api/red/services?env=<env>` and `env=production`', 'Revoke the key and delete the environment; screen and phone'],
  entrada: '- Environment `qa-env-<RUN>`; invalid name `Not Valid!`; 4th environment `qa-env-over`\n- Service `qa-envsvc-<RUN>`, 10 requests',
  esperado: ['environment created and listed', 'limit: 4th rejected (4xx) and screen shows "Environment limit of your plan reached"', 'invalid name 400', 'data in the new environment and not in production', 'deletion 204'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const before = (await c.get('/api/environments')).json || [];
  f.info('environments before', before.map((e) => e.name).join(', '));
  let page = await open(f, '/environments');
  await typeInto(page, 'input[placeholder="e.g. staging"]', env);
  const clicked = await clickText(page, 'Create environment');
  await new Promise((r) => setTimeout(r, 1500));
  const created = ((await c.get('/api/environments')).json || []).some((e) => e.name === env);
  f.ui('created from the screen', created, `click: ${clicked}`);
  if (created) f.onCleanup(() => c.del(`/api/environments/${env}`));
  f.check('invalid name rejected (400)', (await c.post('/api/environments', { name: 'Not Valid!' })).status === 400);
  const cnt = ((await c.get('/api/environments')).json || []).length;
  const over = await c.post('/api/environments', { name: 'qa-env-over' });
  if (over.status < 300) await c.del('/api/environments/qa-env-over');
  const max = limit(c.me, 'max_environments');
  f.check(`environment limit (${max})`, cnt >= max ? over.status >= 400 && over.status < 500 : over.status < 300, `${cnt} environments; next: HTTP ${over.status} ${over.json?.error || ''}`);
  page = await open(f, '/environments');
  await f.crop(page, 'environments-list', { text: 'Your environments' }, 'Account environments including the new one');
  const full = await page.evaluate(() => /Environment limit of .* reached/.test(document.body.innerText));
  f.uxc('screen warns about the environment limit', full || cnt < max);
  if (full) await f.crop(page, 'environments-limit', { text: 'Environment limit' }, 'Limit notice');
  if (created) {
    const k = await apiKey(f, c, env);
    await send(f, c, k, { caller: `${svc}-web`, callee: svc, requests: requests(10) });
    const inEnv = await until(async () => { const r = await c.get(`/api/red/services?range=15m&env=${env}`); return { done: (r.json?.services || []).some((x) => x.service === svc) }; }, { timeout: 240000, every: 5000 });
    f.check('data shows in the key environment', inEnv.done);
    const prod = await c.get('/api/red/services?range=15m&env=production');
    f.check('and not in production', !(prod.json?.services || []).some((x) => x.service === svc));
    const row = ((await c.get('/api/environments')).json || []).find((e) => e.name === env);
    f.check('environment counts 1 active key', row?.active_keys === 1, row?.active_keys);
    await f.screen(`/services?env=${env}&range=15m`, { label: 'Services filtered by environment', expect: [svc], variants: ['dark'], crops: [{ name: 'services-by-environment', selector: '#main table', caption: `Services with env=${env}: only the environment service` }] });
    await c.del(`/api/tokens/${k.id}`);
    const del = await c.del(`/api/environments/${env}`);
    f.check('delete environment', [200, 204].includes(del.status), `HTTP ${del.status} ${del.json?.error || ''}`);
  }
  await f.screen('/environments', { label: 'Environments', expect: ['production'], crops: [{ name: 'environments-screen', text: 'New environment', caption: 'New environment form' }] });
});
