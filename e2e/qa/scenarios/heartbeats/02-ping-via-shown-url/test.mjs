// Heartbeats, scenario 02: running the curl shown on the card arms the heartbeat (OK) and the card
// starts showing "last ping"; wrong tokens answer 404.
import { scenario, sleep } from '../../lib/scenario.mjs';
import { name, until } from '../../lib/data.mjs';
import { card, createHeartbeat, curl } from '../_data.mjs';
import { CFG } from '../../lib/scenario.mjs';

const hbName = name('relatorio'); const slug = name('relatorio');
await scenario(import.meta.url, {
  title: 'Heartbeats: ping through the URL shown on the card',
  objetivo: 'The job copies the curl from the card and runs it; the heartbeat goes from "No data" to "OK" and the card shows the last ping. GET works too and an invalid token leaks nothing (404).',
  pre: ['Account `e2e-tests` signed in', 'No API key: the heartbeat token is the credential'],
  passos: ['Create a 1 hour heartbeat through the API', 'Open Heartbeats and read the curl on the card', 'Check the state before the first ping', 'Run the curl (POST) shown', 'Reload the page', 'Send a GET to the same URL; POST with an unknown and a malformed token'],
  entrada: '- `{ kind: "heartbeat", window_s: 3600, config: { heartbeat: "qa-s-<RUN>-relatorio" } }`\n- Unknown token: `hb_` + 64 zeros; malformed: `nope`',
  esperado: ['Before: "never pinged" and "No data" badge (or "Not evaluated")', 'curl POST: 200; after: OK badge and "last ping" on the card; API with a recent last_ping_at', 'GET: 200', 'Unknown and malformed token: 404'],
}, async (f) => {
  const c = await f.signIn();
  const { id } = await createHeartbeat(f, c, hbName, slug, 3600);
  const t = await f.desk('/heartbeats');
  await t.see(hbName);
  let k = await card(t.page, hbName);
  f.ui('before the ping: "never pinged" and No data/Not evaluated', /never pinged/.test(k?.text || '') && /No data|Not evaluated/.test(k?.text || ''), k?.text.slice(0, 160));
  const url = ((k?.curl || '').match(/https?:\/\/\S+\/ping/) || [])[0];
  f.ui('card shows the ping URL', !!url, url ? url.replace(/(hb_[0-9a-f]{6})[0-9a-f]+/, '$1…') : 'no URL');
  if (url) f.check('curl -X POST of the URL shown: 200', curl('-X', 'POST', url) === '200');
  const okSt = await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 });
  f.check('API: heartbeat OK after the ping', okSt.done);
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === id);
  f.check('API: recent last_ping_at', hb?.last_ping_at && Date.now() - Date.parse(hb.last_ping_at) < 120000, hb?.last_ping_at);
  await t.open('/heartbeats');
  await sleep(1000);
  k = await card(t.page, hbName);
  f.ui('after the ping: OK badge and "last ping" on the card', /\bOK\b/.test(k?.text || '') && /last ping/.test(k?.text || ''), k?.text.slice(0, 160));
  await t.shot('cartao-ok', { text: hbName }, 'Heartbeat armed after the first ping');
  if (url) f.check('GET to the same URL: 200', curl(url) === '200');
  f.check('unknown token: 404', curl('-X', 'POST', `${CFG.url}/api/heartbeats/hb_${'0'.repeat(64)}/ping`) === '404');
  f.check('malformed token: 404', curl(`${CFG.url}/api/heartbeats/nope/ping`) === '404');
  t.clean();
});
