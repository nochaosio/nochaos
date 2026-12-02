// Settings > API keys, scenario 01: create from the UI, secret shown once, ingestion 200, revoke from the UI, ingestion refused within 15 s.
import { scenario } from '../../../lib/scenario.mjs';
import { ingest, otlpLogs, until } from '../../../lib/data.mjs';
import { envName, reactSelect, clickInRow } from '../../_data.mjs';

const env = envName();
await scenario(import.meta.url, {
  title: 'Settings > API keys: create, use and revoke a key from the UI',
  objetivo: 'Full lifecycle of an ingestion key the way an admin does it: create it in the right environment, copy the secret (only once), send data, revoke it and see ingestion refused within the time the page promises (< 15 s).',
  pre: ['Account `e2e-tests` with 1 free environment slot', 'Run alone (own environment and key)'],
  passos: ['API: create the environment `qa-s-env-<RUN>`', 'Open Settings > API keys and pick the environment in "Environment (scope)"', 'Click "Create API key" and read the secret in the banner', 'Send 1 log with the key: 200', 'Click Done and reload: the secret is gone, the list shows only the prefix', 'Revoke from the row (confirm) and time how long until ingestion is refused'],
  entrada: '- Environment `qa-s-env-<RUN>`\n- Log `qa-s-<RUN> antes de revogar`, service `qa-s-<RUN>-chaves`',
  esperado: ['Banner "copy it now, it will not be shown again" with `oop_...`', 'Ingestion 200', 'After reloading: secret absent from the page and the API; row `oop_xxxx••••` Active', 'Row turns Revoked; ingestion 401/403 within 15 s'],
}, async (f) => {
  const c = await f.signIn();
  const cr = await c.post('/api/environments', { name: env });
  if (cr.status === 409) { f.block(`no free environment slot: ${cr.json?.error}`); return; }
  f.onCleanup(async () => {
    for (const k of ((await c.get('/api/tokens')).json || []).filter((x) => x.environment === env && !x.revoked_at)) await c.del(`/api/tokens/${k.id}`);
    await c.del(`/api/environments/${env}`);
  });
  const t = await f.desk('/api-keys');
  await reactSelect(f, t.page, { has: '/3 keys', value: env, label: `pick ${env} in "Environment (scope)"` });
  await t.click('Create API key', { within: '#main' });
  await t.see('copy it now, it will not be shown again');
  const plain = await t.page.evaluate(() => (document.querySelector('#main .banner, #main')?.innerText.match(/oop_[A-Za-z0-9_-]{20,}/) || [])[0] || '');
  f.ui('`oop_...` secret in the banner', /^oop_/.test(plain), plain ? `${plain.slice(0, 8)}…` : 'not found');
  await t.shot('banner', { text: 'copy it now', container: 'b' }, 'Banner "copy it now" (secret outside the crop)');
  const mine = ((await c.get('/api/tokens')).json || []).find((x) => x.environment === env && !x.revoked_at);
  f.check('API lists the environment key, without the secret', mine && !JSON.stringify((await c.get('/api/tokens')).json).includes(plain), mine?.display);
  const send = (body) => ingest(c, plain, 'logs', otlpLogs({ 'service.name': `qa-s-${env}-chaves` }, [{ body }]));
  const s1 = await send(`qa-s-${env} antes de revogar`);
  f.check('ingestion with the new key: 200', s1.status === 200, `HTTP ${s1.status}`);
  await t.click('Done', { within: '#main' });
  await t.open('/api-keys');
  f.ui('after reloading, the secret does not appear', !(await t.text()).includes(plain));
  await t.see(`${mine.display}••••`, { label: 'row shows only the masked prefix' });
  await clickInRow(f, t.page, mine.display, 'Revoke', { label: 'revoke from the row (confirming)' });
  const t0 = Date.now();
  const row = await t.page.evaluate((d) => [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(d))?.innerText || '', mine.display);
  f.ui('row turns Revoked', /Revoked/.test(row), row.replace(/\s+/g, ' '));
  const refused = await until(async () => { const r = await send('depois de revogar'); return { done: [401, 403].includes(r.status), st: r.status }; }, { timeout: 60000, every: 1000 });
  const secs = (Date.now() - t0) / 1000;
  f.check('ingestion refused (401/403) after revoking', refused.done, `HTTP ${refused.st} in ${secs.toFixed(1)} s`);
  f.check('refusal within the 15 s the page promises', refused.done && secs <= 15, `${secs.toFixed(1)} s`);
  await t.shot('revogada', { text: 'Keys', container: 'section' }, 'Revoked key in the list');
  t.clean();
});
