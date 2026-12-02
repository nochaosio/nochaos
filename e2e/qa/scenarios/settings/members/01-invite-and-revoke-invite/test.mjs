// Settings > Members, scenario 01: invite by email from the UI, see the pending invitation and the seat counted, revoke it.
import { scenario } from '../../../lib/scenario.mjs';
import { CFG } from '../../../../../lib/oop.mjs';
import { reactSelect, clickInRow, tipText } from '../../_data.mjs';

const email = `qa-s-${CFG.runId}@example.com`;
await scenario(import.meta.url, {
  title: 'Settings > Members: invite a colleague and revoke the invitation',
  objetivo: 'The admin invites someone with a role, sees the invitation in "Open invitations" taking a seat and can revoke it before it is accepted.',
  pre: ['Account `e2e-tests` (Pro, 8 seats), owner signed in'],
  passos: ['Open Settings > Members and read "N of 8 seats"', 'Type `qa-s-<RUN>@example.com` in E-mail, pick Viewer and click "Send invitation"', 'Check the banner, the row in "Open invitations" and the counter', 'Click Revoke on the invitation row', 'Check that it is gone from the page and the API and the counter went back'],
  entrada: '- E-mail `qa-s-<RUN>@example.com`, role `viewer`',
  esperado: ['Banner "Invitation sent to qa-s-<RUN>@example.com"', 'Row with the email, Viewer badge and "expires"', 'Counter +1', 'After Revoke: row disappears, API without the invitation, counter goes back'],
}, async (f) => {
  const c = await f.signIn();
  f.onCleanup(async () => { for (const i of ((await c.get('/api/members/invitations')).json || []).filter((x) => x.email === email)) await c.del(`/api/members/invitations/${i.id}`); });
  const m = (await c.get('/api/members')).json; const inv0 = (await c.get('/api/members/invitations')).json || [];
  const used = m.members.length + inv0.length;
  const t = await f.desk('/members');
  const seats = async (n, label) => { const tx = await tipText(t.page, 'About Members'); return f.ui(label, tx.includes(`${n} of ${m.max_members} seats`), tx.replace(/\s+/g, ' ').slice(0, 140)); };
  await seats(used, `header Tip: "${used} of ${m.max_members} seats"`);
  await t.type('input[type=email]', email);
  await reactSelect(f, t.page, { css: 'form select', has: 'Viewer', value: 'viewer', label: 'Viewer role' });
  await t.click('Send invitation', { within: '#main' });
  await t.see(`Invitation sent to ${email}`);
  await t.see([email, 'expires'], { label: 'invitation listed in Open invitations' });
  const api = ((await c.get('/api/members/invitations')).json || []).find((x) => x.email === email);
  f.check('API: pending invitation with viewer role', api?.role === 'viewer', JSON.stringify(api && { role: api.role, expires_at: api.expires_at }));
  await seats(used + 1, 'invitation takes a seat');
  await t.shot('convite', { text: 'Open invitations' }, 'Pending invitation');
  const sub = await tipText(t.page, 'About Members');
  if (/People with access to \./.test(sub)) f.bug({ sev: 'low', title: 'Members: "People with access to ." on a personal account (empty organization name)', detail: `Subtitle: "${sub.replace(/\s+/g, ' ').slice(0, 120)}" (Members.jsx uses me.tenant.org_name, empty on a personal account).` });
  await clickInRow(f, t.page, email, 'Revoke', { dialog: false, label: 'revoke the invitation' });
  f.uxc('revoking an invitation asks for confirmation (like removing a member)', false, 'Revoke acts on click, with no confirm (Members.jsx, Revoke button of the invitations)');
  const still = await t.page.evaluate((e) => [...document.querySelectorAll('#main tbody tr')].some((x) => x.innerText.includes(e)), email);
  f.ui('invitation disappears from Open invitations', !still);
  f.check('API without the invitation', !((await c.get('/api/members/invitations')).json || []).some((x) => x.email === email));
  await seats(used, 'counter goes back');
  t.clean();
});
