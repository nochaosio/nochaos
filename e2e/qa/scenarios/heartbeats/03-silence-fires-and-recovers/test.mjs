// Heartbeats, scenario 03: a 1 min heartbeat that stops pinging fires (Firing, "silent for"),
// goes back to OK on the next ping, and the history records both transitions.
import { scenario } from '../../lib/scenario.mjs';
import { name, until } from '../../lib/data.mjs';
import { card, createHeartbeat, curl, pingUrl } from '../_data.mjs';

const hbName = name('fila'); const slug = name('fila');
await scenario(import.meta.url, {
  title: 'Heartbeats: silence fires and the next ping recovers',
  objetivo: 'The dead man\'s switch works: after the first ping, one minute without a ping fires the alert ("Firing" card with the silence time), the next ping recovers and the alert history shows the transitions.',
  pre: ['Account `e2e-tests` signed in'],
  passos: ['Create a 1 min heartbeat with grace 0 through the API', 'Ping once and wait for OK', 'Stop pinging until it fires (up to ~3 min)', 'Open Heartbeats and check the card', 'Ping again and wait for OK', 'Click "History" on the card'],
  entrada: '- `{ kind: "heartbeat", window_s: 60, for_s: 0, config: { heartbeat: "qa-s-<RUN>-fila" } }`',
  esperado: ['OK after the 1st ping', 'Firing after ~60 s of silence; card with Firing badge and "silent for N min"', 'OK again after the ping', '"History" opens `/alerts/<id>` with OK → Firing and Firing → OK; same in the API'],
}, async (f) => {
  const c = await f.signIn();
  const { id, token } = await createHeartbeat(f, c, hbName, slug, 60);
  f.check('1st ping: 200', curl('-X', 'POST', pingUrl(token)) === '200');
  f.check('OK after the 1st ping', (await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 })).done);
  const t0 = Date.now();
  const fired = await until(async () => { const r = await c.get(`/api/alerts/${id}`); return { done: r.json?.status?.state === 'firing', st: r.json?.status }; }, { timeout: 240000, every: 5000 });
  f.check('fires after the silence', fired.done, `after ${Math.round((Date.now() - t0) / 1000)} s; silence ${Math.round(fired.st?.value || 0)} s`);
  const t = await f.desk('/heartbeats');
  await t.see(hbName);
  const k = await card(t.page, hbName);
  f.ui('card: Firing and "silent for N min"', /Firing/.test(k?.text || '') && /silent for \d+ min/.test(k?.text || ''), k?.text.slice(0, 200));
  await t.shot('cartao-firing', { text: hbName }, 'Heartbeat firing because of silence');
  f.check('ping again: 200', curl(pingUrl(token)) === '200');
  f.check('back to OK on the next ping', (await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 })).done);
  await t.open('/heartbeats');
  const clicked = await t.page.evaluate((n) => { const s = [...document.querySelectorAll('#main .card')].find((x) => x.innerText.includes(n) && x.querySelector('pre')); const a = s && [...s.querySelectorAll('a')].find((x) => x.innerText.trim() === 'History'); a?.click(); return !!a; }, hbName);
  f.ui('click "History" on the card', clicked);
  await new Promise((r) => setTimeout(r, 1500));
  t.expectUrl(new RegExp(`/alerts/${id}`));
  await t.see(['OK →', 'Firing →'], { timeout: 40000, label: 'history with OK → Firing and Firing → OK' });
  const hist = ((await c.get(`/api/alerts/${id}/history`)).json || []).map((x) => `${x.from}->${x.to}`);
  f.check('API: history ok->firing and firing->ok', hist.includes('ok->firing') && hist.includes('firing->ok'), hist.join(' '));
  await t.shot('historico', { text: 'History' }, 'Heartbeat history');
  t.clean();
});
