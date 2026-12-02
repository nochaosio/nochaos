// Settings > API keys: create from the screen (shown once), masked in the list, limit of 3 per environment, revoke from the screen, ingestion rejected.
import { CFG, ingest, otlpLogs, until } from '../../../../lib/oop.mjs';
import { Feature, open, clickText, QA_ENV } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Settings > API keys',
  objetivo: 'Verify the ingestion key lifecycle from the screen: creation in the chosen environment, one-time display of the secret, masking in the list, limit of 3 per environment, revocation and rejection at ingestion.',
  pre: ['Account `e2e-tests`', 'Environment `qa-feat` (created by the run, with the run shared key)'],
  passos: ['On `/api-keys`, pick `qa-feat` and click "Create API key"', 'Read the secret in the "copy it now" banner; click Done; reload and check it no longer shows', 'Send 1 log with the new key: 200', 'Create keys up to the limit; check 409 and the screen notice', 'Revoke from the screen (confirmation) and send again: 401/403', 'Key without an environment: 400'],
  entrada: '- Environment `qa-feat`\n- Log `qa-keys-<RUN> before revoke` and `after revoke`',
  esperado: ['secret `oop_...` only in the banner', 'list shows `oop_xxxx••••` and never the secret', 'limit of 3 per environment with a notice', 'revoked: ingestion 401/403 within 60 s', 'screen without errors, phone without scroll'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  if (!((await c.get('/api/environments')).json || []).some((e) => e.name === QA_ENV)) await c.post('/api/environments', { name: QA_ENV });
  const before = new Set(((await c.get('/api/tokens')).json || []).map((t) => t.id));
  let page = await open(f, '/api-keys');
  await page.evaluate((env) => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === env && o.text.includes('keys'))); if (s) { const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, env); s.dispatchEvent(new Event('change', { bubbles: true })); } }, QA_ENV);
  await new Promise((r) => setTimeout(r, 400));
  f.ui('click "Create API key"', (await clickText(page, 'Create API key')) === true);
  await new Promise((r) => setTimeout(r, 1500));
  const plain = await page.evaluate(() => (document.body.innerText.match(/oop_[A-Za-z0-9_-]{20,}/) || [])[0] || '');
  f.ui('secret shown once in the banner', /^oop_/.test(plain), plain ? `${plain.slice(0, 10)}…` : 'not found');
  // A print of the banner would show the whole secret: crop only the banner title.
  await f.crop(page, 'api-key-banner', { text: 'copy it now', container: 'b' }, 'Banner "copy it now, it will not be shown again" (secret outside the crop)');
  const mine = ((await c.get('/api/tokens')).json || []).filter((t) => !before.has(t.id));
  const id = mine[0]?.id;
  if (id) f.onCleanup(() => c.del(`/api/tokens/${id}`));
  f.check('API lists the key without the secret', id && !JSON.stringify((await c.get('/api/tokens')).json).includes(plain), mine[0]?.display);
  await clickText(page, 'Done');
  page = await open(f, '/api-keys');
  f.ui('after reload, the secret no longer shows', !(await page.evaluate((p) => document.body.innerText.includes(p), plain)));
  await f.crop(page, 'api-keys-list', { text: 'Keys', container: 'section' }, 'List of masked keys');
  const key = { plain };
  f.check('ingestion with the new key: 200', (await ingest(c, key, 'logs', otlpLogs({ 'service.name': `qa-keys-${CFG.runId}` }, [{ body: `qa-keys-${CFG.runId} before revoke` }]))).status === 200);
  const extra = [];
  let r = { status: 0 };
  for (let i = 0; i < 3; i++) { r = await c.post('/api/tokens', { environment: QA_ENV }); if (r.status === 201) { extra.push(r.json.token.id); f.onCleanup(() => c.del(`/api/tokens/${r.json.token.id}`)); } else break; }
  f.check('limit of 3 keys per environment (409)', r.status === 409, `${extra.length} extra, then HTTP ${r.status} ${r.json?.error || ''}`);
  page = await open(f, '/api-keys');
  await page.evaluate((env) => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === env && o.text.includes('keys'))); if (s) { const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, env); s.dispatchEvent(new Event('change', { bubbles: true })); } }, QA_ENV);
  await new Promise((r) => setTimeout(r, 500));
  const lim = await page.evaluate(() => document.body.innerText.includes('already has 3 active keys'));
  f.uxc('screen warns about the 3-key limit', lim);
  if (lim) await f.crop(page, 'api-keys-limit', { text: 'This environment already has', container: 'form' }, 'Key limit notice');
  for (const x of extra) await c.del(`/api/tokens/${x}`);
  // Revoke from the screen.
  page = await open(f, '/api-keys');
  page.once('dialog', (d) => d.accept());
  const disp = mine[0]?.display;
  const rv = await page.evaluate((d) => { const tr = [...document.querySelectorAll('tbody tr')].find((t) => t.innerText.includes(d)); const b = [...(tr?.querySelectorAll('button') || [])].find((x) => x.innerText.includes('Revoke')); b?.click(); return !!b; }, disp);
  await new Promise((r) => setTimeout(r, 2000));
  const t = ((await c.get('/api/tokens')).json || []).find((x) => x.id === id);
  f.ui('revoke from the screen', rv && !!t?.revoked_at, t?.revoked_at || 'not revoked');
  const refused = await until(async () => ({ done: [401, 403].includes((await ingest(c, key, 'logs', otlpLogs({ 'service.name': 'x' }, [{ body: 'after revoke' }]))).status) }), { timeout: 90000, every: 3000 });
  f.check('revoked key rejected at ingestion', refused.done);
  f.check('key without an environment: 400', (await c.post('/api/tokens', {})).status === 400);
  await f.screen('/api-keys', { label: 'API keys', expect: [QA_ENV], crops: [{ name: 'api-keys-form', text: 'New API key', caption: 'New key form' }] });
});
