// Heartbeats: create from the screen, ping with the curl shown, nodata -> ok -> firing -> ok, token dead after delete.
import { execFileSync } from 'node:child_process';
import { CFG, until, sleep } from '../../../lib/oop.mjs';
import { Feature } from '../lib/qa.mjs';

const R = CFG.runId; const uiName = `qa-hb-${R} nightly backup`; const slug = `qa-hb-${R}-fast`;
const SPEC = {
  title: 'Heartbeats',
  objetivo: 'Verify the lifecycle of a heartbeat: creation through the screen form, ping URL with token, ping with curl (GET/POST, no key), states nodata -> ok -> firing after silence -> ok, history and invalid token after delete.',
  pre: ['Account `e2e-tests` with a session', 'No key needed (the heartbeat token is the credential)'],
  passos: ['On `/heartbeats`, click "New heartbeat", type the name, interval "1 hour", create', 'Copy the curl shown on the card and run it', 'Create a 1 min heartbeat (`<slug>`) through the API to see it fire', 'Ping, wait for ok; wait 60 s of silence until firing; ping again until ok', 'History; duplicate and invalid slug; unknown and malformed token', 'Delete from the screen (confirmation) and through the API; ping with the deleted token'],
  entrada: `- From the screen: name \`qa-hb-<RUN> nightly backup\`, "Expected at least every" = 1 hour
- Through the API: \`{ kind: "heartbeat", window_s: 60, config: { heartbeat: "qa-hb-<RUN>-fast" } }\`
- Pings: \`curl -fsS -X POST https://nochaos.io/api/heartbeats/<token>/ping\` and GET`,
  esperado: ['new card with curl and token `hb_...`', 'ping 200; last ping recorded', 'nodata before the 1st ping, ok after, firing after ~60 s, ok on the next ping', 'history ok->firing and firing->ok', 'duplicate and invalid slug 400; unknown token 404', 'deleted: ping 404'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const curl = (...a) => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', ...a], { encoding: 'utf8' });
  const { page } = await f.browser();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${CFG.url}/heartbeats?theme=kanagawa`, { waitUntil: 'networkidle2' });
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'New heartbeat')?.click());
  await sleep(600);
  const nameInput = await page.$('input[placeholder="e.g. Nightly backup"]');
  f.ui('"New heartbeat" form opens', !!nameInput);
  if (nameInput) {
    await nameInput.type(uiName);
    await page.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.text === '1 hour')); if (s) { s.value = '3600'; s.dispatchEvent(new Event('change', { bubbles: true })); } });
    await f.crop(page, 'heartbeat-form', { text: 'Expected at least every' }, 'New heartbeat form filled in');
    const btn = await page.evaluate(() => [...document.querySelectorAll('button[type=submit]')].map((b) => b.innerText.trim())[0]);
    f.info('create button text', btn);
    if (/—/.test(btn || '')) f.bug({ sev: 'low', title: `Heartbeats: create button with long text ("${btn}")`, known: 'production-readiness "create heartbeat button text"', detail: 'Confirmed.' });
    await page.evaluate(() => document.querySelector('button[type=submit]')?.click());
    await sleep(2500);
  }
  const list = (await c.get('/api/heartbeats')).json || [];
  const ui = list.find((h) => h.name === uiName);
  f.ui('heartbeat created from the screen', !!ui, ui ? `${ui.config?.heartbeat} ${ui.window_s}s` : 'not found');
  if (ui) f.onCleanup(() => c.del(`/api/alerts/${ui.id}`));
  f.ui('slug derived from the name', ui?.config?.heartbeat === `qa-hb-${R}-nightly-backup`, ui?.config?.heartbeat);
  await page.reload({ waitUntil: 'networkidle2' }); await sleep(1500);
  const shownCurl = await page.evaluate((n) => { const card = [...document.querySelectorAll('section.card')].find((s) => s.innerText.includes(n)); return card?.querySelector('pre')?.innerText || ''; }, uiName);
  const url = (shownCurl.match(/https?:\/\/\S+\/ping/) || [])[0];
  f.ui('card shows the curl with the hb_ token', /hb_[0-9a-f]{32,}/.test(shownCurl), shownCurl.split('\n').pop().replace(/(hb_[0-9a-f]{6})[0-9a-f]+/, '$1…'));
  await f.crop(page, 'heartbeat-card', { text: uiName }, 'Heartbeat card with the ping curl');
  if (url) f.check('curl -X POST shown on screen: 200', curl('-X', 'POST', url) === '200');
  await sleep(2000);
  const after = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === ui?.id);
  f.check('last ping recorded', after?.last_ping_at && Date.now() - Date.parse(after.last_ping_at) < 60000, after?.last_ping_at);

  // 1 min heartbeat to see it fire.
  const rule = { name: `qa-hb-${R} fast`, kind: 'heartbeat', op: '<', threshold: 1, window_s: 60, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { heartbeat: slug } };
  const cr = await c.post('/api/alerts', rule); const id = cr.json?.id;
  f.check('1 min heartbeat created; comparison fixed at silence > window', id && cr.json?.op === '>' && cr.json?.threshold === 60, `${cr.json?.op} ${cr.json?.threshold}`);
  f.onCleanup(() => id && c.del(`/api/alerts/${id}`));
  f.check('duplicate slug rejected', (await c.post('/api/alerts', rule)).status === 400);
  f.check('invalid slug rejected', (await c.post('/api/alerts', { ...rule, config: { heartbeat: 'Bad Slug!' } })).status === 400);
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === id);
  const nd = await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'nodata' }), { timeout: 60000, every: 5000 });
  f.check('never pinged: nodata', nd.done);
  const purl = `${CFG.url}/api/heartbeats/${hb?.token}/ping`;
  f.check('ping GET 200', curl(purl) === '200');
  f.check('unknown token 404', curl('-X', 'POST', `${CFG.url}/api/heartbeats/hb_${'0'.repeat(64)}/ping`) === '404');
  f.check('malformed token 404', curl(`${CFG.url}/api/heartbeats/nope/ping`) === '404');
  f.check('ok while pinging', (await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 })).done);
  const t0 = Date.now();
  const fired = await until(async () => { const r = await c.get(`/api/alerts/${id}`); return { done: r.json?.status?.state === 'firing', st: r.json?.status }; }, { timeout: 200000, every: 5000 });
  f.check('fires after 60 s of silence', fired.done, `after ${Math.round((Date.now() - t0) / 1000)} s without a ping, silence ${Math.round(fired.st?.value || 0)} s`);
  await f.screen('/heartbeats', { label: 'Heartbeats (firing)', expect: [rule.name, /firing|silent/i],
    crops: [{ name: 'heartbeat-firing', text: rule.name, container: 'section', caption: '1 min heartbeat firing (silence)' }] });
  f.check('ping again', curl(purl) === '200');
  f.check('recovers on the next ping', (await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 })).done);
  const hist = ((await c.get(`/api/alerts/${id}/history`)).json || []).map((x) => `${x.from}->${x.to}`);
  f.check('history ok->firing and firing->ok', hist.includes('ok->firing') && hist.includes('firing->ok'), hist.join(' '));
  // Delete from the screen the heartbeat created from the screen (confirm() accepted).
  page.once('dialog', (d) => d.accept());
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${CFG.url}/heartbeats?theme=kanagawa`, { waitUntil: 'networkidle2' }); await sleep(1500);
  await page.evaluate((n) => { const card = [...document.querySelectorAll('section.card')].find((s) => s.innerText.includes(n)); [...(card?.querySelectorAll('button') || [])].find((b) => b.innerText.includes('Delete'))?.click(); }, uiName);
  await sleep(2500);
  f.ui('deleting from the screen removes the heartbeat', !((await c.get('/api/heartbeats')).json || []).some((h) => h.id === ui?.id));
  if (url) f.check('URL of the deleted heartbeat responds 404', curl(url) === '404');
  f.check('delete 1 min heartbeat', [200, 204].includes((await c.del(`/api/alerts/${id}`)).status));
  f.check('deleted token responds 404', curl(purl) === '404');
});
