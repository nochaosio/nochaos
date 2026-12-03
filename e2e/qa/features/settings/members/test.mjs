// Settings > Members: personal account (no members) and the invitation.
import { CFG } from '../../../../lib/oop.mjs';
import { Feature, open } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Settings > Members',
  objetivo: 'Verify the members screen and API on a personal account: the owner listed, the explanation that members belong to company accounts, and how the invitation behaves. Company account invitations depend on email (B7) and are not exercised here.',
  pre: ['Account `e2e-tests` (personal, Pro plan, max_members 8)'],
  passos: ['`GET /api/members`', '`POST /api/members/invitations` with `qa-invite-<RUN>@example.com`', 'Open `/members` (dark, light, phone) and check the text (personal Pro has 8 seats: full screen)', 'Look for the text "People with access to ." (known issue)', 'Check whether the Settings menu shows "Members" for a personal account'],
  entrada: '- invitation: `{ "email": "qa-invite-<RUN>@example.com", "role": "member" }`',
  esperado: ['owner `e2e-tests` with role owner', 'invitation rejected on a personal account (4xx with a reason) or created and revoked', 'screen lists the owner (account with seats) or explains that members belong to company accounts', 'no "People with access to ."'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const m = (await c.get('/api/members')).json;
  f.check('owner listed', m?.members?.some((x) => x.role === 'owner' && x.username === c.me.user.username), JSON.stringify(m?.members?.map((x) => `${x.username}:${x.role}`)));
  f.info('kind and limit', `${m?.kind}, max_members ${m?.max_members}`);
  const inv = await c.post('/api/members/invitations', { email: `qa-invite-${CFG.runId}@example.com`, role: 'member' });
  if (inv.status < 300) {
    f.check('invitation created', true, `HTTP ${inv.status}`);
    for (const i of ((await c.get('/api/members/invitations')).json || []).filter((x) => x.email?.includes(CFG.runId))) await c.del(`/api/members/invitations/${i.id}`);
    f.info('invitation', `${m?.kind} account with ${m?.max_members} seats accepts the invitation (HTTP ${inv.status}); invitation revoked right after. The invitation email does not leave the cluster (B7).`);
  } else f.check('invitation on a personal account rejected with a reason', inv.status >= 400 && inv.status < 500 && !!inv.json?.error, `HTTP ${inv.status} ${inv.json?.error || ''}`);
  // More than 1 seat (Pro: 8), or no limit (0, the community edition), gets
  // the full members screen; a single seat gets the explanation.
  const seats = m?.max_members === 0 || (m?.max_members || 1) > 1;
  const r = await f.screen('/members', { label: 'Members', expect: [seats ? c.me.user.username : /company/i],
    crops: seats ? [{ name: 'members-screen', text: 'Invite a colleague', caption: 'Invite a colleague' }, { name: 'members-header', selector: '#main header, .page-header', caption: 'Header "People with access to ..."' }] : [{ name: 'members-screen', text: 'Members are part of company accounts', caption: 'Personal account: explanation' }] });
  const t = r.dark?.text || '';
  const bad = /People with access to \./.test(t);
  f.uxc('no "People with access to ." (empty name)', !bad, bad ? 'text present' : 'absent');
  if (bad) f.bug({ sev: 'low', title: 'Members: "People with access to ." on a personal account', known: 'production-readiness (Members.jsx:66, 94, 98)', detail: 'Confirmed.' });
  const page = await open(f, '/setup');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('a')].map((a) => a.innerText.trim()).filter((x) => x === 'Members'));
  f.info('Members link in the Settings menu', tabs.length ? 'present' : 'absent');
  f.uxc('members page reachable from the Settings menu', tabs.length > 0 || !seats, tabs.length ? 'present' : 'absent from the menu, but the page works and accepts invitations');
  if (!tabs.length && seats) f.bug({ sev: 'low', title: 'Members: a personal account with seats (Pro, 8) has the page and accepts invitations, but the item does not show in the Settings menu', detail: 'The only way in is typing /members. Either show it in the menu or make clear that invitations are for company accounts.' });
});
