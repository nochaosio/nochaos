import { HeartPulse, Plus, Trash2 } from '../components/icons.jsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import StatusBars from '../components/StatusBars.jsx';
import { Card, CodeBlock, Empty, ErrorText, Loading, PageHeader, Segmented } from '../components/ui.jsx';
import { ago, count } from '../format.js';
import { FORS, HEARTBEAT_INTERVALS, heartbeatURL, SEVERITIES, slugify, STATE_KIND, STATE_LABEL } from '../lib/alerts.js';
import { useMe } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import { can, readOnlyReason } from '../lib/roles.js';
import { accountReadOnly } from '../lib/extensions.js';

// Heartbeats: a dead man's switch per job. Creating one mints a ping token;
// the job calls the URL on schedule and the alert fires when it goes silent.
export default function Heartbeats() {
  const { me } = useMe();
  const list = usePoll(() => api.heartbeats(), 10000, []);
  const [form, setForm] = useState(null); // null = closed
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');

  const blank = { name: '', window_s: 3600, for_s: 0, severity: 'warning' };
  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.createAlert({
        name: form.name, kind: 'heartbeat', op: '>', threshold: form.window_s, window_s: form.window_s,
        for_s: form.for_s, severity: form.severity, environment: '', enabled: true,
        config: { heartbeat: slugify(form.name) },
      });
      setForm(null);
      list.reload();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (hb) => {
    if (!window.confirm(`Delete the heartbeat "${hb.name}"? Its ping URL stops working immediately.`)) return;
    setErr(null);
    try {
      await api.deleteAlert(hb.id);
      list.reload();
    } catch (x) { setErr(x); }
  };

  const intervalLabel = (s) => HEARTBEAT_INTERVALS.find(([v]) => v === s)?.[1] || `${Math.round(s / 60)} min`;
  const rows = list.data || [];
  return (
    <Page crumbs={[['Heartbeats']]}>
      <PageHeader title="Heartbeats" subtitle="A dead man's switch per job: your cron or service pings its URL on schedule, and the alert fires when it goes silent. The first ping arms it."
        actions={<button className="btn primary" disabled={ro} title={roReason || undefined} onClick={() => setForm(blank)}><Plus />New heartbeat</button>} />
      <ErrorText error={list.error || err} />
      {form && (
        <Card title="New heartbeat" style={{ marginBottom: 16 }}>
          <form className="grid g4" style={{ alignItems: 'end' }} onSubmit={create}>
            <label className="field"><span>Name</span>
              <input className="input" maxLength={100} placeholder="e.g. Nightly backup" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
            </label>
            <label className="field"><span>Expected at least every</span>
              <select className="input" value={form.window_s} onChange={(e) => setForm({ ...form, window_s: Number(e.target.value) })}>
                {HEARTBEAT_INTERVALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Grace</span>
              <select className="input" value={form.for_s} onChange={(e) => setForm({ ...form, for_s: Number(e.target.value) })}>
                {FORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <div className="field"><span>Severity</span>
              <Segmented value={form.severity} onChange={(severity) => setForm({ ...form, severity })} options={SEVERITIES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])} />
            </div>
            <div className="row span4" style={{ gap: 8 }}>
              <button type="submit" className="btn primary" disabled={busy || !form.name.trim() || !slugify(form.name)}>{busy ? <span className="spinner" /> : <HeartPulse />}Create heartbeat</button>
              <button type="button" className="btn ghost" onClick={() => setForm(null)}>Cancel</button>
              <span className="subtle small">The ping URL appears on its card once created.</span>
            </div>
          </form>
        </Card>
      )}
      {list.loading && !list.data ? <Loading rows={4} /> : rows.length === 0 ? (
        <Empty icon={HeartPulse} title="No heartbeats yet">Create one, put its ping URL in your cron or job, and you will know the moment it stops running.</Empty>
      ) : rows.map((hb) => (
        <Card key={hb.id} className={`hb-card ${hb.status?.state === 'firing' ? 'burning' : ''}`} style={{ marginBottom: 12 }}>
          <div className="row-between" style={{ alignItems: 'start', gap: 16, flexWrap: 'wrap' }}>
            <div className="stack-sm" style={{ minWidth: 260 }}>
              <div className="row" style={{ gap: 8 }}>
                <HeartPulse size={15} color="var(--text-3)" />
                <span className="strong">{hb.name}</span>
                <span className={`badge ${STATE_KIND[hb.status?.state] || 'neutral'}`}>{STATE_LABEL[hb.status?.state] || 'Not evaluated'}</span>
                <span className={`sev ${hb.severity}`}>{hb.severity}</span>
                {!hb.enabled && <span className="badge neutral">disabled</span>}
              </div>
              <span className="subtle small">
                expected every {intervalLabel(hb.window_s)}{hb.for_s > 0 ? `, ${intervalLabel(hb.for_s)} grace` : ''},{' '}
                {hb.last_ping_at ? `last ping ${ago(hb.last_ping_at)}` : 'never pinged (arms on the first ping)'}
                {hb.status?.value != null && hb.status?.state === 'firing' ? `, silent for ${count(Math.round(hb.status.value / 60))} min` : ''}
              </span>
              <div className="row" style={{ gap: 8 }}>
                <Link className="btn sm" to={`/alerts/${hb.id}`}>History</Link>
                <Link className="btn sm" to={`/alerts/${hb.id}/edit`}>Edit</Link>
                <button type="button" className="btn sm danger" disabled={ro} title={roReason || undefined} onClick={() => remove(hb)}><Trash2 />Delete</button>
              </div>
            </div>
            <div className="grow" style={{ minWidth: 320, maxWidth: 640 }}>
              {hb.token
                ? <CodeBlock>{`# ping on every run (GET also works)\ncurl -fsS -X POST ${heartbeatURL(hb.token)}`}</CodeBlock>
                : accountReadOnly(me)
                  ? <CodeBlock>{`# ping on every run (GET also works)\ncurl -fsS -X POST ${heartbeatURL('hb_…')}\n# this shared account's own jobs ping it; its token stays private`}</CodeBlock>
                  : <span className="subtle small">Ping token not provisioned yet; reload in a moment.</span>}
            </div>
          </div>
          <StatusBars rule={hb} />
        </Card>
      ))}
    </Page>
  );
}
