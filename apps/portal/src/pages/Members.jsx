import { limitOf, usedOf } from '../lib/edition.js';
import { label } from '../lib/extensions.js';

/** What to do when every seat is taken. */
const seatsFull = (me) => label('limitReached', { text: 'All seats are taken. Remove someone or ask an admin of the installation to raise the limit.' }, me, 'members').text;
import { Mail, Trash2, UserPlus, Users } from '../components/icons.jsx';
import { Fragment, useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import AccessProfiles from '../components/AccessProfiles.jsx';
import { Banner, Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { can, readOnlyReason, ROLES } from '../lib/roles.js';

const ROLE_BADGE = { owner: 'brand', admin: 'info', member: 'ok', viewer: '' };

export default function Members() {
  const { me } = useMe();
  const admin = can(me, 'admin');
  const owner = can(me, 'owner');
  const list = useAsync(() => api.members(), []);
  const profiles = useAsync(() => api.profiles(), []);
  const invites = useAsync(() => (admin ? api.invitations() : Promise.resolve([])), [admin]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');
  const [err, setErr] = useState(null);
  const [sent, setSent] = useState(null);

  // Personal accounts have no organization name.
  const org = me.tenant?.org_name || 'this account';
  if (limitOf(me, 'max_members') === 1) {
    return (
      <Page crumbs={[['Settings'], ['Members']]}>
        <PageHeader title="Members" />
        <Empty icon={Users} title="Members are part of company accounts">Personal accounts have a single user. Create a company account to invite colleagues with roles.</Empty>
      </Page>
    );
  }
  const members = list.data?.members || [];
  const open = invites.data || [];
  const max = list.data?.max_members || limitOf(me, 'max_members'); // 0: no limit
  const full = max > 0 && members.length + open.length >= max;
  // Admins manage members and viewers; only the owner manages admins.
  const canManage = (m) => m.user_id !== undefined && m.role !== 'owner' && (owner || (admin && m.role !== 'admin'));
  const assignable = ROLES.filter(([id]) => owner || id !== 'admin');

  const run = (fn) => async () => {
    setErr(null);
    try {
      await fn();
      list.reload();
      invites.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const invite = async (e) => {
    e.preventDefault();
    setErr(null);
    setSent(null);
    try {
      await api.invite(email.trim(), role);
      setSent(email.trim());
      setEmail('');
      invites.reload();
    } catch (x) {
      setErr(x);
    }
  };

  return (
    <Page crumbs={[['Settings'], ['Members']]}>
      <PageHeader title="Members" subtitle={max ? `People with access to ${org}. ${usedOf(me, members.length + open.length, 'max_members')} seats (open invitations count).` : `People with access to ${org}. Invite colleagues with roles.`} />
      <ErrorText error={list.error || err} />
      {sent && <div style={{ marginBottom: 16 }}><Banner kind="ok">Invitation sent to <b>{sent}</b>. The link is valid for 7 days.</Banner></div>}
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <div className="span2 stack">
          <Card tight title="Members">
            {list.loading && !list.data ? <Loading rows={3} /> : (
              <table className="table">
                <thead><tr><th className="first">User</th><th style={{ width: 150 }}>Role</th><th style={{ width: 190 }}>Access profile</th><th>Joined</th><th className="right last" /></tr></thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.user_id}>
                      <td className="first">
                        <div className="row"><span className="avatar">{m.username.slice(0, 2).toUpperCase()}</span>
                          <span><span className="strong" style={{ fontWeight: 600 }}>{m.username}</span>{m.username === me.user.username && <span className="subtle small"> (you)</span>}{m.mfa && <span className="badge ok" style={{ marginLeft: 6 }} title="Signs in with two-factor authentication">2FA</span>}<div className="subtle small">{m.email}</div></span>
                        </div>
                      </td>
                      <td>
                        {canManage(m) && m.username !== me.user.username ? (
                          <select className="input" value={m.role} onChange={(e) => run(() => api.setMemberRole(m.user_id, e.target.value))()}>
                            {assignable.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                          </select>
                        ) : <span className={`badge ${ROLE_BADGE[m.role]}`} style={{ textTransform: 'capitalize' }}>{m.role}</span>}
                      </td>
                      <td>
                        {m.role === 'owner' || m.role === 'admin' ? <span className="subtle small">everything</span>
                          : admin && profiles.data ? (
                            <select className="input" aria-label={`Access profile of ${m.username}`} value={m.profile_id || ''}
                              onChange={(e) => run(async () => { await api.setMemberProfile(m.user_id, e.target.value); profiles.reload(); })()}>
                              <option value="">Role only</option>
                              {profiles.data.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                          ) : <span className="small">{m.profile || <span className="subtle">role only</span>}</span>}
                      </td>
                      <td className="muted" title={date(m.created_at)}>{ago(m.created_at)}</td>
                      <td className="right last">
                        {canManage(m) && m.username !== me.user.username && (
                          <button type="button" className="btn sm ghost icon danger" title="Remove from the account"
                            onClick={() => window.confirm(`Remove ${m.username} from ${org}? Their access ends within seconds.`) && run(() => api.removeMember(m.user_id))()}><Trash2 /></button>
                        )}
                        {m.username === me.user.username && m.role !== 'owner' && (
                          <button type="button" className="btn sm" onClick={async () => {
                            if (!window.confirm(`Leave ${org}?`)) return;
                            await api.removeMember('me').catch(setErr);
                            window.location.href = '/';
                          }}>Leave</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <AccessProfiles data={profiles.data} reload={() => { profiles.reload(); list.reload(); }} admin={admin} />
          {admin && (
            <Card tight title="Open invitations" hint="expire after 7 days">
              {open.length === 0 ? <Empty icon={Mail} title="No open invitations" /> : (
                <table className="table">
                  <tbody>
                    {open.map((i) => (
                      <tr key={i.id}>
                        <td className="first"><span className="row"><Mail size={14} color="var(--text-3)" />{i.email}</span></td>
                        <td><span className={`badge ${ROLE_BADGE[i.role]}`} style={{ textTransform: 'capitalize' }}>{i.role}</span></td>
                        <td className="muted small">by {i.invited_by}, expires {date(i.expires_at)}</td>
                        <td className="right last"><button type="button" className="btn sm ghost" onClick={run(() => api.revokeInvitation(i.id))}>Revoke</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )}
        </div>
        <div className="stack">
          <Card title="Invite a colleague">
            <form className="stack" onSubmit={invite}>
              <label className="field"><span>E-mail</span><input className="input" type="email" required maxLength={254} disabled={!admin || full} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <label className="field"><span>Role</span>
                <select className="input" value={role} disabled={!admin || full} onChange={(e) => setRole(e.target.value)}>
                  {assignable.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <button type="submit" className="btn primary" disabled={!admin || full || !email}><UserPlus />Send invitation</button>
              {!admin && <span className="subtle small">{readOnlyReason(me, 'admin')}</span>}
              {admin && full && <span className="subtle small">{seatsFull(me)}</span>}
            </form>
          </Card>
          <Card title="Roles">
            <dl className="kv" style={{ gridTemplateColumns: '70px 1fr' }}>
              <dt>Owner</dt><dd>Created the account. Everything, including cancelling it.</dd>
              {ROLES.map(([id, label, text]) => <Fragment key={id}><dt>{label}</dt><dd>{text}</dd></Fragment>)}
            </dl>
          </Card>
        </div>
      </div>
    </Page>
  );
}
