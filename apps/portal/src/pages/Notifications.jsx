import { Bell, Plus, Trash2 } from '../components/icons.jsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';

const KINDS = {
  slack: {
    label: 'Slack',
    placeholder: 'https://hooks.slack.com/services/T000/B000/XXXX',
    help: 'In Slack: Apps, Incoming Webhooks, Add to Slack, pick the channel and copy the Webhook URL.',
  },
  discord: {
    label: 'Discord',
    placeholder: 'https://discord.com/api/webhooks/123/abc',
    help: 'In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy Webhook URL.',
  },
  email: {
    label: 'E-mail',
    field: 'E-mail address',
    type: 'email',
    stored: 'The address is stored encrypted and shown masked.',
    placeholder: 'oncall@example.com',
    help: 'One address per channel: a person, or a team list your mail provider fans out. Messages come from the platform address; check the spam folder for the first one.',
  },
  webhook: {
    label: 'Webhook (any HTTPS endpoint)',
    placeholder: 'https://example.com/hooks/alerts?token=…',
    help: 'Receives a JSON POST with version, title, text and the alert event (rule, severity, value, threshold, link). Use it for PagerDuty, Opsgenie, Teams workflows, n8n or your own service; put a secret token in the URL to authenticate it.',
  },
};

const SEVERITIES = [
  ['info', 'Every alert (info and above)'],
  ['warning', 'Warning and critical'],
  ['critical', 'Critical only'],
];

const empty = { kind: 'slack', name: '', url: '', min_severity: 'info', environment: '' };

export default function Notifications() {
  const { me } = useMe();
  // NOTIFY_KEY missing on the platform: nothing can be sent, so say it first
  // (older APIs do not report it: assume configured).
  const off = me?.platform?.notifications === false;
  const ro = !can(me, 'admin') || off;
  const roReason = off ? 'Notifications are not configured on this platform.' : readOnlyReason(me, 'admin');
  const channels = useAsync(() => api.channels());
  const envs = useAsync(() => api.environments());
  const [form, setForm] = useState(empty);
  const [err, setErr] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState('');

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const create = async (e) => {
    e.preventDefault();
    setErr(null);
    setNotice(null);
    setBusy('create');
    try {
      const c = await api.createChannel(form);
      setForm({ ...empty, kind: form.kind });
      channels.reload();
      // A first message right away: the person sees it arrive in Slack/Discord.
      try {
        await api.testChannel(c.id);
        setNotice({ kind: 'ok', text: `Channel "${c.name}" saved. A test message was sent to it.` });
      } catch (x) {
        setNotice({ kind: 'warn', text: `Channel "${c.name}" saved, but the test message failed: ${x.message}` });
      }
      channels.reload();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy('');
    }
  };

  const test = async (c) => {
    setErr(null);
    setNotice(null);
    setBusy(`test:${c.id}`);
    try {
      await api.testChannel(c.id);
      setNotice({ kind: 'ok', text: `Test message sent to "${c.name}".` });
    } catch (x) {
      setNotice({ kind: 'warn', text: `Test to "${c.name}" failed: ${x.message}` });
    } finally {
      setBusy('');
      channels.reload();
    }
  };

  const toggle = async (c) => {
    setErr(null);
    try {
      await api.updateChannel(c.id, { name: c.name, min_severity: c.min_severity, environment: c.environment, enabled: !c.enabled });
      channels.reload();
    } catch (x) {
      setErr(x);
    }
  };

  const remove = async (c) => {
    if (!window.confirm(`Delete channel "${c.name}"? Alerts stop going there; messages not sent yet are dropped.`)) return;
    setErr(null);
    try {
      await api.deleteChannel(c.id);
      channels.reload();
    } catch (x) {
      setErr(x);
    }
  };

  const rows = channels.data || [];
  const kind = KINDS[form.kind];

  return (
    <Page crumbs={[['Settings'], ['Notifications']]}>
      <PageHeader title="Notifications"
        subtitle="Where alerts are sent. Every channel gets a message when an alert starts firing and another when it resolves, for the alerts that match its severity and environment." />
      <ErrorText error={channels.error || envs.error || err} />
      {notice && <Banner kind={notice.kind} action={<button className="btn sm" onClick={() => setNotice(null)}>Dismiss</button>}>{notice.text}</Banner>}
      {off && (
        <Banner kind="warn">
          Notifications are not configured on this platform yet, so alerts are evaluated and listed but not sent anywhere. The operator sets NOTIFY_KEY on the API and the alerter to enable channels.
        </Banner>
      )}
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <Card className="span2" tight title="Channels" hint={`${rows.filter((c) => c.enabled).length} active`}>
          {channels.loading && !channels.data ? <Loading /> : rows.length === 0 ? (
            <Empty icon={Bell} title="No channel yet">
              Alerts are evaluated and listed in <Link to="/alerts">Alerts</Link>, but nobody is told. Add an e-mail, Slack, Discord or webhook channel.
            </Empty>
          ) : (
            <table className="table">
              <thead><tr><th className="first">Channel</th><th>Sends</th><th>Status</th><th className="right last" /></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="first">
                      <div><b>{c.name}</b> <span className="tag">{KINDS[c.kind]?.label || c.kind}</span></div>
                      <div className="subtle small mono">{c.url_hint}</div>
                    </td>
                    <td className="small">
                      <div>{SEVERITIES.find(([v]) => v === c.min_severity)?.[1]}</div>
                      <div className="subtle">{c.environment ? `Environment ${c.environment}` : 'All environments'}</div>
                    </td>
                    <td className="small">
                      {!c.enabled ? <span className="badge">Paused</span>
                        : c.last_error ? <span className="badge error" title={c.last_error}>Failing</span>
                          : <span className="badge ok">Active</span>}
                      <div className="subtle" title={c.last_error || undefined}>
                        {c.last_error ? `${c.last_error.slice(0, 80)}${c.last_error_at ? `, ${ago(c.last_error_at)}` : ''}`
                          : c.last_sent_at ? <span title={date(c.last_sent_at)}>Last message {ago(c.last_sent_at)}</span> : 'Nothing sent yet'}
                      </div>
                    </td>
                    <td className="right last">
                      {!ro && (
                        <span className="row" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn sm" disabled={busy === `test:${c.id}`} onClick={() => test(c)}>{busy === `test:${c.id}` ? 'Sending' : 'Send test'}</button>
                          <button className="btn sm" onClick={() => toggle(c)}>{c.enabled ? 'Pause' : 'Resume'}</button>
                          <button className="btn sm danger" onClick={() => remove(c)} aria-label={`Delete ${c.name}`}><Trash2 /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="New channel">
          <form className="stack" onSubmit={create}>
            <label className="field">
              <span>Service</span>
              <select className="input" value={form.kind} onChange={set('kind')}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Name</span>
              <input className="input" value={form.name} onChange={set('name')} placeholder={form.kind === 'slack' ? '#alerts' : form.kind === 'webhook' ? 'on-call pager' : form.kind === 'email' ? 'on-call team' : 'ops channel'} required maxLength={100} />
            </label>
            <label className="field">
              <span>{kind.field || 'Webhook URL'}</span>
              <input className="input mono" type={kind.type || 'text'} value={form.url} onChange={set('url')} placeholder={kind.placeholder} required autoComplete="off" spellCheck={false} />
              <span className="subtle small" style={{ fontWeight: 400 }}>{kind.help} {kind.stored || 'The URL is stored encrypted and never shown again.'}</span>
            </label>
            <label className="field">
              <span>Alerts to send</span>
              <select className="input" value={form.min_severity} onChange={set('min_severity')}>
                {SEVERITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Environment</span>
              <select className="input" value={form.environment} onChange={set('environment')}>
                <option value="">All environments</option>
                {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
              </select>
            </label>
            <button type="submit" className="btn primary" disabled={ro || busy === 'create'} title={roReason || undefined}>
              <Plus />{busy === 'create' ? 'Saving' : 'Add channel and send a test'}
            </button>
            {ro && <span className="subtle small">{roReason}</span>}
          </form>
        </Card>
      </div>
    </Page>
  );
}
