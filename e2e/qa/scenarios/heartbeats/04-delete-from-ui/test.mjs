// Heartbeats, scenario 04: deleting from the card asks for confirmation; cancel keeps it, confirm removes it
// and the ping URL stops working right away.
import { scenario } from '../../lib/scenario.mjs';
import { name } from '../../lib/data.mjs';
import { createHeartbeat, curl, pingUrl } from '../_data.mjs';

const hbName = name('limpeza'); const slug = name('limpeza');
const del = (t, n) => t.page.evaluate((x) => { const s = [...document.querySelectorAll('#main .card')].find((e) => e.innerText.includes(x) && e.querySelector('pre')); const b = s && [...s.querySelectorAll('button')].find((e) => e.innerText.includes('Delete')); b?.click(); return !!b; }, n);
await scenario(import.meta.url, {
  title: 'Heartbeats: delete from the UI',
  objetivo: 'Deleting a heartbeat is reversible until confirmation: cancelling the dialog keeps the card; confirming removes the card and invalidates the ping URL immediately.',
  pre: ['Account `e2e-tests` signed in'],
  passos: ['Create a 1 hour heartbeat through the API and ping it once', 'Open Heartbeats, click "Delete" on the card and CANCEL', 'Click "Delete" again and CONFIRM', 'Ping the old URL'],
  entrada: '- `{ kind: "heartbeat", window_s: 3600, config: { heartbeat: "qa-s-<RUN>-limpeza" } }`',
  esperado: ['Dialog names the heartbeat and warns that the URL stops working', 'Cancel: card stays and the API still has the heartbeat', 'Confirm: card disappears, API without the heartbeat', 'Ping to the old URL: 404'],
}, async (f) => {
  const c = await f.signIn();
  const { id, token } = await createHeartbeat(f, c, hbName, slug, 3600);
  f.check('initial ping: 200', curl('-X', 'POST', pingUrl(token)) === '200');
  const t = await f.desk('/heartbeats');
  await t.see(hbName);
  let msg = '';
  t.page.removeAllListeners('dialog');
  t.page.once('dialog', (d) => { msg = d.message(); d.dismiss().catch(() => {}); });
  f.ui('click "Delete" (cancel)', await del(t, hbName));
  await new Promise((r) => setTimeout(r, 1500));
  f.ui('dialog names the heartbeat and the effect on the URL', msg.includes(hbName) && /ping URL stops working/i.test(msg), msg);
  await t.see(hbName, { label: 'cancel keeps the card' });
  f.check('cancel: API still has the heartbeat', ((await c.get('/api/heartbeats')).json || []).some((h) => h.id === id));
  t.page.once('dialog', (d) => d.accept().catch(() => {}));
  f.ui('click "Delete" (confirm)', await del(t, hbName));
  await t.notSee(hbName, { label: 'confirm removes the card' });
  f.check('confirm: API without the heartbeat', !((await c.get('/api/heartbeats')).json || []).some((h) => h.id === id));
  f.check('old ping URL: 404', curl('-X', 'POST', pingUrl(token)) === '404');
  t.clean();
});
