// Settings > Members, scenario 03: the owner cannot change their own role; roles offered and role descriptions.
import { scenario } from '../../../lib/scenario.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Members: role change limits',
  objetivo: 'Nobody demotes or promotes themselves by accident: the owner\'s own row has no role picker or trash button; the invitation offers Admin/Member/Viewer (never Owner) and the page explains each role.',
  pre: ['Account `e2e-tests`, owner signed in (no other members)'],
  passos: ['Open Members', 'Read the `e2e-tests (you)` row: Owner badge, no select or trash button', 'Read the role options in the invitation', 'Read the Roles card', 'API: `PUT /api/members/<my id> {"role":"viewer"}` and an invitation with `role=owner`'],
  entrada: '- Role `viewer` on the user itself; invitation `qa-s-<RUN>-owner@example.com` with `owner`',
  esperado: ['Owner row with the badge only', 'Options Admin, Member, Viewer', 'Roles card with Owner, Admin, Member, Viewer', 'API: 400 "you cannot change your own role"; owner invitation 400'],
}, async (f) => {
  const c = await f.signIn();
  const me = ((await c.get('/api/members')).json?.members || []).find((m) => m.username === c.me.user.username);
  const t = await f.desk('/members');
  const row = await t.page.evaluate((u) => { const tr = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(u)); return tr && { text: tr.innerText, select: !!tr.querySelector('select'), buttons: tr.querySelectorAll('button').length }; }, me.username);
  f.ui('owner row: Owner badge, no picker or button', row && /owner/i.test(row.text) && /\(you\)/.test(row.text) && !row.select && row.buttons === 0, JSON.stringify(row && { select: row.select, buttons: row.buttons }));
  const opts = await t.page.evaluate(() => [...document.querySelectorAll('#main form select option')].map((o) => o.text));
  f.ui('invitation offers Admin, Member and Viewer (no Owner)', opts.join(',') === 'Admin,Member,Viewer', opts.join(', '));
  await t.see(['Roles', 'Owner', 'Admin', 'Member', 'Viewer', 'Read-only access'], { label: 'Roles card explains the roles' });
  await t.shot('papeis', { text: 'Roles' }, 'Roles card');
  const r = await c.put(`/api/members/${me.user_id}`, { role: 'viewer' });
  f.check('API: owner cannot change their own role (400)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  const o = await c.post('/api/members/invitations', { email: `qa-s-${process.env.RUN_ID || 'x'}-owner@example.com`, role: 'owner' });
  if (o.status === 201) { await c.del(`/api/members/invitations/${o.json.id}`); f.bug({ sev: 'high', title: 'Members: API accepts an invitation with the owner role', detail: 'POST /api/members/invitations role=owner returned 201.' }); }
  f.check('API: invitation with owner role refused (400)', o.status === 400, `HTTP ${o.status} ${o.json?.error || ''}`);
  t.clean();
});
