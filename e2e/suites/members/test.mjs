// members: invitation, acceptance, roles and password reset through real
// e-mail (Mailpit). See README.md.
import { CFG, Client, Suite, signIn, until } from '../../lib/oop.mjs';

const MAILPIT = CFG.get('MAILPIT_URL', 'http://localhost:18025');

async function mailTo(address, subject) {
  const found = await until(async () => {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`).then((x) => x.json()).catch(() => ({}));
    const m = (r.messages || []).find((x) => !subject || subject.test(x.Subject));
    return { done: !!m, m };
  }, { timeout: 60000, every: 1500 });
  if (!found.m) return null;
  return fetch(`${MAILPIT}/api/v1/message/${found.m.ID}`).then((x) => x.json());
}
const tokenIn = (msg, path) => (msg?.Text?.match(new RegExp(`${path}\\S*[?&]token=([A-Za-z0-9_\\-]+)`)) || [])[1];

await new Suite('members').run(async (s) => {
  const admin = await signIn(s);
  const run = CFG.runId;
  const email = `member-${run}@example.com`;
  const username = `member-${run}`.slice(0, 30);
  const pw1 = `Mb-${run}-first-1`;
  const pw2 = `Mb-${run}-second-2`;

  // 1. invitation
  const inv = await admin.post('/api/members/invitations', { email, role: 'member' });
  s.check('admin invites a member', [200, 201].includes(inv.status), `HTTP ${inv.status} ${inv.text.slice(0, 120)}`);
  const mail = await mailTo(email, /invit/i);
  s.check('invitation e-mail arrives', !!mail, mail?.Subject || 'nothing in Mailpit');
  const token = tokenIn(mail, '/invit');
  s.check('invitation e-mail has a link with a token', !!token, (mail?.Text || '').slice(0, 160));
  const linkHost = (mail?.Text?.match(/https?:\/\/[^/\s]+/) || [])[0];
  const publicOrigin = new URL(CFG.publicUrl || CFG.url).origin;
  s.check('invitation link points at the public URL', linkHost === publicOrigin, `${linkHost} vs ${publicOrigin}`);

  // 2. acceptance
  const anon = new Client('invitee');
  const info = await anon.get(`/api/invitations/${token}`);
  s.check('invitation can be opened without a session', info.status === 200, `HTTP ${info.status}`);
  const acc = await anon.post('/api/invitations/accept', { token, username, password: pw1 });
  s.check('accepting creates the member', [200, 201].includes(acc.status), `HTTP ${acc.status} ${acc.text.slice(0, 120)}`);
  const member = new Client('member');
  const li = await member.post('/api/auth/login', { login: username, password: pw1 });
  s.check('the member signs in', li.status === 200, `HTTP ${li.status}`);
  const me = (await member.get('/api/me')).json || {};
  s.check('same organization as the admin', me.tenant?.id === admin.tenant, `${me.tenant?.id} vs ${admin.tenant}`);
  const role = me.role || me.member?.role || me.user?.role;
  s.check('with the member role', role === 'member', String(role));
  const again = await anon.post('/api/invitations/accept', { token, username: `${username}x`, password: pw1 });
  s.check('an invitation is single-use', again.status >= 400, `HTTP ${again.status}`);

  // 3. roles
  const nope = await member.post('/api/members/invitations', { email: `x-${email}`, role: 'member' });
  s.check('a member cannot invite', nope.status === 403, `HTTP ${nope.status}`);

  // 4. password reset
  const fg = await anon.post('/api/auth/forgot', { email });
  s.check('forgot password is accepted', [200, 202, 204].includes(fg.status), `HTTP ${fg.status}`);
  const rmail = await mailTo(email, /reset|password/i);
  const rtoken = tokenIn(rmail, '/reset');
  s.check('reset e-mail arrives with a token', !!rtoken, rmail?.Subject || 'nothing in Mailpit');
  const rs = await anon.post('/api/auth/reset', { token: rtoken, password: pw2 });
  s.check('the token sets a new password', [200, 204].includes(rs.status), `HTTP ${rs.status} ${rs.text.slice(0, 120)}`);
  const rs2 = await anon.post('/api/auth/reset', { token: rtoken, password: pw1 });
  s.check('the reset token is single-use', rs2.status >= 400, `HTTP ${rs2.status}`);
  s.check('the old password stops working', (await new Client('old').post('/api/auth/login', { login: username, password: pw1 })).status === 401);
  s.check('the new password works', (await new Client('new').post('/api/auth/login', { login: username, password: pw2 })).status === 200);

  // 5. removal
  const list = (await admin.get('/api/members')).json;
  const row = (list?.members || list || []).find((m) => m.username === username);
  s.check('the admin sees the member', !!row, JSON.stringify((list?.members || list || []).map((m) => m.username)));
  if (row) {
    const del = await admin.del(`/api/members/${row.user_id || row.id}`);
    s.check('the admin removes the member', [200, 204].includes(del.status), `HTTP ${del.status} ${del.text?.slice(0, 120)}`);
    const gone = await new Client('gone').post('/api/auth/login', { login: username, password: pw2 });
    s.check('a removed member cannot sign in', [401, 403].includes(gone.status), `HTTP ${gone.status} ${gone.json?.error || ''}`);
  }
});
