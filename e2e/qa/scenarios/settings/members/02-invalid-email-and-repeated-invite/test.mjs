// Settings > Members, scenario 02: an invalid email does not leave the page; inviting the same email twice is explained.
import { scenario } from '../../../lib/scenario.mjs';
import { CFG, sleep } from '../../../../../lib/oop.mjs';

const email = `qa-s-${CFG.runId}-rep@example.com`;
await scenario(import.meta.url, {
  title: 'Settings > Members: invalid email and repeated invitation',
  objetivo: 'Common mistakes when inviting (mistyped email, inviting twice) must be caught with a clear message, without using a seat or breaking the page.',
  pre: ['Account `e2e-tests` (Pro, 8 seats)'],
  passos: ['Type `nao-e-email` and click "Send invitation"', 'Check that no invitation was created', 'Invite `qa-s-<RUN>-rep@example.com`', 'Invite the same email again', 'API: `POST /api/members/invitations` with `a@b` and with a space in the middle'],
  entrada: '- `nao-e-email`; `qa-s-<RUN>-rep@example.com` twice; API `x y@example.com`',
  esperado: ['Invalid email stopped by the form, nothing created', 'Second invitation: pending invitation message (409), only 1 invitation in the list', 'API 400 for an invalid email'],
}, async (f) => {
  const c = await f.signIn();
  f.onCleanup(async () => { for (const i of ((await c.get('/api/members/invitations')).json || []).filter((x) => x.email.includes(CFG.runId))) await c.del(`/api/members/invitations/${i.id}`); });
  const n0 = ((await c.get('/api/members/invitations')).json || []).length;
  const t = await f.desk('/members');
  await t.type('input[type=email]', 'nao-e-email');
  await t.click('Send invitation', { within: '#main' });
  const invalid = await t.page.evaluate(() => !document.querySelector('#main input[type=email]').checkValidity());
  f.ui('form stops the invalid email', invalid);
  f.check('nothing created with an invalid email', ((await c.get('/api/members/invitations')).json || []).length === n0);
  await t.type('input[type=email]', email);
  await t.click('Send invitation', { within: '#main' });
  await t.see(`Invitation sent to ${email}`);
  await t.type('input[type=email]', email);
  await t.click('Send invitation', { within: '#main' });
  await sleep(800);
  const tx = await t.text();
  f.ui('same second invitation: error explained on the page', /pending|already|exists/i.test(tx) && !tx.includes(`Invitation sent to ${email}`), (tx.match(/[^\n]*(pending|already|exists)[^\n]*/i) || ['no message'])[0].slice(0, 140));
  const mine = ((await c.get('/api/members/invitations')).json || []).filter((x) => x.email === email);
  f.check('only 1 invitation for the email', mine.length === 1, `${mine.length}`);
  await t.shot('repetido', { selector: '#main', maxHeight: 500 }, 'Repeated invitation');
  for (const bad of ['a@b@c', 'x y@example.com']) {
    const r = await c.post('/api/members/invitations', { email: bad, role: 'member' });
    if (r.status === 201) await c.del(`/api/members/invitations/${r.json.id}`);
    f.check(`API refuses "${bad}" (400)`, r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  }
  t.state.failed.splice(0, t.state.failed.length, ...t.state.failed.filter((x) => !/409 POST \/api\/members\/invitations/.test(x)));
  t.state.errors.splice(0, t.state.errors.length, ...t.state.errors.filter((e) => !/409/.test(e)));
  t.clean();
});
