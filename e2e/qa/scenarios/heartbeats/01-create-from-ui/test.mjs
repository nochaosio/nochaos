// Heartbeats, scenario 01: create a heartbeat through the form; the card shows up with the ping
// curl (hb_ token), "never pinged" and the slug derived from the name.
import { scenario } from '../../lib/scenario.mjs';
import { name } from '../../lib/data.mjs';
import { card } from '../_data.mjs';

const hbName = `${name('backup')} Noturno`;
const slug = `${name('backup')}-noturno`;
await scenario(import.meta.url, {
  title: 'Heartbeats: create a heartbeat from the UI',
  objetivo: 'Whoever wants to watch a cron job creates the heartbeat in a few clicks (as in Healthchecks.io / Cronitor / Datadog "check run"), gets the ping URL with its own token right away, and understands that the alarm only arms on the first ping.',
  pre: ['Account `e2e-tests` signed in'],
  passos: ['Open Heartbeats and click "New heartbeat"', 'Type the name, choose "1 hour" in "Expected at least every", Grace "5 min", Severity Critical', 'Check the text of the create button', 'Click the create button', 'Check the new card and the API'],
  entrada: '- Name `qa-s-<RUN>-backup Noturno`; interval 1 hour; grace 5 min; critical\n- Expected slug (derived from the name): `qa-s-<RUN>-backup-noturno`',
  esperado: ['Form closes and the card shows up with the name, "expected every 1 hour, 5 min grace" and "never pinged"', 'Card with `curl -fsS -X POST https://.../api/heartbeats/hb_<token>/ping`', 'API: kind heartbeat, window 3600, for 300, critical, derived slug'],
}, async (f) => {
  const c = await f.signIn();
  const t = await f.desk('/heartbeats');
  await t.click('New heartbeat', { within: '#main' });
  await t.see('Expected at least every', { label: '"New heartbeat" form opens' });
  await t.type('Nightly backup', hbName, { label: 'type the name' });
  await t.select('Expected at least every', '1 hour');
  await t.select('Grace', '5 min');
  await t.click('Critical', { within: '#main form', exact: true });
  const btn = await t.page.$eval('#main form button[type=submit]', (b) => b.innerText.trim()).catch(() => '');
  f.info('create button text', btn);
  if (/—/.test(btn)) f.bug({ sev: 'low', title: `Heartbeats: create button with a long sentence and a dash ("${btn}")`, detail: 'The button says "Create — the ping URL appears below": the instruction should be help text; the button label should be just "Create heartbeat". Heartbeats.jsx, form submit button.' });
  await t.shot('formulario', { text: 'Expected at least every' }, 'New heartbeat form filled in');
  await t.page.$eval('#main form button[type=submit]', (b) => b.click());
  await new Promise((r) => setTimeout(r, 2500));
  await t.notSee('Expected at least every', { label: 'form closes after creating' });
  await t.see(hbName);
  const k = await card(t.page, hbName);
  f.ui('card: interval, grace and "never pinged"', /expected every 1 hour, 5 min grace/.test(k?.text || '') && /never pinged/.test(k?.text || ''), k?.text.slice(0, 200));
  f.ui('card: curl POST with hb_ token', /curl -fsS -X POST https?:\/\/\S+\/api\/heartbeats\/hb_[0-9a-f]{32,}\/ping/.test(k?.curl || ''), (k?.curl || '').replace(/(hb_[0-9a-f]{6})[0-9a-f]+/, '$1…'));
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.name === hbName);
  if (hb) f.onCleanup(() => c.del(`/api/alerts/${hb.id}`));
  f.check('API: heartbeat created with the values from the UI', hb && hb.window_s === 3600 && hb.for_s === 300 && hb.severity === 'critical' && hb.config?.heartbeat === slug, hb ? `${hb.config?.heartbeat} ${hb.window_s}s grace ${hb.for_s}s ${hb.severity}` : 'not found');
  f.check('API: the curl token is the heartbeat token', hb?.token && (k?.curl || '').includes(hb.token));
  await t.shot('cartao', { text: hbName }, 'Heartbeat card with the ping curl');
  t.clean();
});
