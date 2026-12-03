import { CircleCheck, Save, Send, Trash2 } from '../components/icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';
import { PROVIDERS, SIGNAL_LABELS, bytes, examplePath, fromView, validate } from '../lib/dataExport.js';

// Data export (docs/data-export.md): a copy of the organization's logs,
// metrics, spans and events in its own S3-compatible bucket.
export default function DataExport() {
  const { me } = useMe();
  const ro = !can(me, 'admin');
  const view = useAsync(() => api.dataExport(), []);
  const [form, setForm] = useState(null);
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState('');
  const [test, setTest] = useState(null);

  useEffect(() => { if (view.data) setForm(fromView(view.data)); }, [view.data]);
  const saved = useMemo(() => (view.data ? fromView(view.data) : null), [view.data]);
  const dirty = form && saved && (JSON.stringify(form) !== JSON.stringify(saved) || secret !== '');

  const crumbs = [['Settings'], ['Data export']];
  if (!form) return <Page crumbs={crumbs}><ErrorText error={view.error} /><Loading rows={8} /></Page>;
  const v = view.data;
  if (!v.available || !v.allowed) {
    return (
      <Page crumbs={crumbs}>
        <PageHeader title="Data export" subtitle="Send a copy of your logs, metrics, spans and events to your own bucket." />
        <Banner kind="warn">{!v.available
          ? 'Data export is not configured on this installation (DATA_EXPORT_KEY or NOTIFY_KEY). Ask the person who runs nochaos.'
          : 'Your plan does not include data export.'}</Banner>
      </Page>
    );
  }

  const problem = validate(form, secret, v.secret_set);
  const update = (patch) => { setForm((f) => ({ ...f, ...patch })); setOk(''); setTest(null); };
  const body = () => ({ ...form, secret_key: secret });
  const run = async (what, fn) => {
    setBusy(what);
    setErr(null);
    try {
      await fn();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy('');
    }
  };
  const save = () => run('save', async () => {
    await api.saveDataExport(body());
    setSecret('');
    view.reload();
    setOk(form.enabled ? 'Saved. The first objects arrive within a minute or two.' : 'Saved. Export is paused.');
  });
  const runTest = () => run('test', async () => setTest(await api.testDataExport(body())));
  const remove = () => {
    if (!window.confirm('Remove the data export destination? Nothing already in your bucket is deleted.')) return;
    run('delete', async () => {
      await api.deleteDataExport();
      setSecret('');
      view.reload();
      setOk('Removed. Nothing more is sent to the bucket.');
    });
  };

  const st = v.status;
  const statusBadge = !v.configured ? null : !form.enabled ? <span className="badge">paused</span>
    : st?.last_error ? <span className="badge error" title={st.last_error}>failing</span>
      : st?.last_success_at ? <span className="badge ok"><CircleCheck size={12} />exporting</span>
        : <span className="badge">waiting for data</span>;

  return (
    <Page crumbs={crumbs} actions={!ro && (
      <button type="button" className="btn primary" disabled={!dirty || !!problem || !!busy} onClick={save}>{busy === 'save' ? <span className="spinner" /> : <Save />}Save</button>
    )}>
      <PageHeader title="Data export" badge={statusBadge}
        subtitle="Send a copy of your logs, metrics, spans and events to your own S3-compatible bucket, one folder per signal. Your data controls (Data privacy) apply before anything leaves." />
      {ro && <div style={{ marginBottom: 16 }}><Banner kind="info">{readOnlyReason(me, 'admin')}</Banner></div>}
      <ErrorText error={err} />
      {ok && !dirty && <div style={{ marginBottom: 16 }}><Banner kind="ok">{ok}</Banner></div>}
      {st?.last_error && form.enabled && (
        <div style={{ marginBottom: 16 }}>
          <Banner kind="error">The last upload failed{st.last_error_at ? ` ${ago(st.last_error_at)}` : ''}: <span className="mono">{st.last_error}</span>. Export pauses for a few minutes after a failure and tries again; nochaos keeps your data meanwhile.</Banner>
        </div>
      )}
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <div className="span2 stack">
          <Card title="Bucket">
            <div className="stack">
              <label className="row" style={{ gap: 8 }}>
                <input type="checkbox" checked={form.enabled} disabled={ro} onChange={(e) => update({ enabled: e.target.checked })} />
                <span>Export is on</span>
              </label>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="subtle small">Fill in for:</span>
                {PROVIDERS.map((p) => <button key={p.name} type="button" className="btn sm" disabled={ro} onClick={() => update(p.fill(form))}>{p.name}</button>)}
              </div>
              <div className="grid g2">
                <Field label="Endpoint" hint="host or host:port, e.g. s3.us-east-1.amazonaws.com">
                  <input className="input mono" value={form.endpoint} disabled={ro} maxLength={253} onChange={(e) => update({ endpoint: e.target.value.trim() })} />
                </Field>
                <Field label="Region" hint="us-east-1, auto for R2">
                  <input className="input mono" value={form.region} disabled={ro} maxLength={64} onChange={(e) => update({ region: e.target.value.trim() })} />
                </Field>
                <Field label="Bucket">
                  <input className="input mono" value={form.bucket} disabled={ro} maxLength={63} onChange={(e) => update({ bucket: e.target.value.trim().toLowerCase() })} />
                </Field>
                <Field label="Folder (prefix)" hint="optional, e.g. nochaos/production">
                  <input className="input mono" value={form.prefix} disabled={ro} maxLength={512} onChange={(e) => update({ prefix: e.target.value.trim() })} />
                </Field>
                <Field label="Access key ID">
                  <input className="input mono" value={form.access_key_id} disabled={ro} autoComplete="off" maxLength={256} onChange={(e) => update({ access_key_id: e.target.value.trim() })} />
                </Field>
                <Field label="Secret access key" hint={v.secret_set ? 'stored encrypted; leave empty to keep it' : 'stored encrypted, never shown again'}>
                  <input className="input mono" type="password" value={secret} disabled={ro} autoComplete="new-password" placeholder={v.secret_set ? '••••••••' : ''} maxLength={1024} onChange={(e) => { setSecret(e.target.value); setOk(''); setTest(null); }} />
                </Field>
              </div>
              <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={form.use_tls} disabled={ro} onChange={(e) => update({ use_tls: e.target.checked })} />HTTPS</label>
                <label className="row" style={{ gap: 6 }} title="Needed by MinIO, Ceph and Garage; AWS and R2 work either way"><input type="checkbox" checked={form.path_style} disabled={ro} onChange={(e) => update({ path_style: e.target.checked })} />Path-style URLs</label>
              </div>
              <div>
                <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Signals</div>
                <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                  {v.all_signals.map((s) => (
                    <label key={s} className="row" style={{ gap: 6 }}>
                      <input type="checkbox" disabled={ro} checked={form.signals.includes(s)}
                        onChange={(e) => update({ signals: e.target.checked ? [...form.signals, s].sort() : form.signals.filter((x) => x !== s) })} />
                      {SIGNAL_LABELS[s] || s}
                    </label>
                  ))}
                </div>
              </div>
              {problem && dirty && <span className="subtle small">{problem}</span>}
              {!ro && (
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn" disabled={!!problem || !!busy} onClick={runTest}>{busy === 'test' ? <span className="spinner" /> : <Send />}Test connection</button>
                  {v.configured && <button type="button" className="btn danger" disabled={!!busy} onClick={remove}><Trash2 />Remove</button>}
                  {test && (test.ok
                    ? <span className="badge ok"><CircleCheck size={12} />Wrote <span className="mono">{test.object}</span></span>
                    : <span className="badge error mono" title={test.error}>{test.error}</span>)}
                </div>
              )}
            </div>
          </Card>
        </div>
        <div className="stack">
          <Card title="Status">
            {!v.configured ? <span className="subtle">Not configured yet.</span> : (
              <table className="table">
                <tbody>
                  <tr><td className="first subtle">Last upload</td><td className="last right" title={st?.last_success_at ? date(st.last_success_at) : ''}>{st?.last_success_at ? ago(st.last_success_at) : 'never'}</td></tr>
                  <tr><td className="first subtle">Exported</td><td className="last right">{bytes(st?.exported_bytes)} in {(st?.exported_objects || 0).toLocaleString()} objects</td></tr>
                  {st?.last_error && <tr><td className="first subtle">Last error</td><td className="last right small" title={st.last_error_at ? date(st.last_error_at) : ''}>{st.last_error}</td></tr>}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Layout in the bucket" hint="Hive-style partitions">
            <div className="stack small">
              <div className="mono" style={{ wordBreak: 'break-all', padding: 10, background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)' }}>{examplePath(form)}</div>
              <span className="subtle">One folder per signal: {form.signals.map((s) => SIGNAL_LABELS[s] || s).join(', ') || 'none selected'}. Each object is gzipped JSON Lines in the OpenTelemetry (OTLP/JSON) format; events are one JSON object per line. Athena, DuckDB, Spark and ClickHouse read the partitions as they are.</span>
              <span className="subtle">Give the key write access only: <span className="mono">s3:PutObject</span> on the folder (and <span className="mono">s3:DeleteObject</span> on <span className="mono">_nochaos/</span> for the test). A lifecycle rule in the bucket sets how long it keeps data.</span>
            </div>
          </Card>
        </div>
      </div>
    </Page>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="stack" style={{ gap: 4 }}>
      <span className="small" style={{ fontWeight: 600 }}>{label}</span>
      {children}
      {hint && <span className="subtle small">{hint}</span>}
    </label>
  );
}
