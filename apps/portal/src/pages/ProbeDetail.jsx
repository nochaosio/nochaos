import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Bell, CircleAlert, Clock, Gauge, Lock, Pencil, Percent, Play, Plus, RefreshCw, Timer, Trash2 } from '../components/icons.jsx';
import { ProbeForm, ResultView, StatusStrip } from '../components/ProbeParts.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Kpi, Loading, ModuleLink, PageHeader, Segmented, useModuleOn } from '../components/ui.jsx';
import { ago, ms } from '../format.js';
import { STATE_KIND as ALERT_KIND, STATE_LABEL as ALERT_LABEL } from '../lib/alerts.js';
import { useMe } from '../lib/context.jsx';
import { useAsync, usePoll } from '../lib/hooks.js';
import {
  certDays, certKind, duration, every, fillBuckets, labelsText, moduleSummary, phaseSeries, PROBER_LABEL, probeState, RANGES, STATE_KIND, STATE_LABEL, uptimeKind, uptimeText,
} from '../lib/probes.js';
import { can, readOnlyReason } from '../lib/roles.js';

const time = (iso) => new Date(iso).toLocaleString();

/** One probe: status over the range, latency by phase, incidents and the check log. */
export default function ProbeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me } = useMe();
  const [range, setRange] = useState('24h');
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [open, setOpen] = useState(null); // expanded result
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [notice, setNotice] = useState(null);
  const data = usePoll(() => api.probe(id, { range }), 20000, [id, range]);
  const results = usePoll(() => api.probeResults(id, { range, failures: failuresOnly ? '1' : '', limit: 100 }), 20000, [id, range, failuresOnly]);
  const modules = useAsync(() => api.probeModules(), []);
  const limits = useAsync(() => api.probes().then((r) => r.limits).catch(() => null), []);
  // The alerts card belongs to the alerts module: no call, no card without it.
  const alertsOn = useModuleOn('alerts');
  const alerts = useAsync(() => (!alertsOn ? Promise.resolve([]) : api.alerts().then((list) => list.filter((a) => a.kind === 'probe' && a.config?.probe === id)).catch(() => [])), [id, alertsOn]);
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');

  const reload = () => { data.reload(); results.reload(); };
  const act = async (fn, after) => {
    setBusy(true);
    setErr(null);
    try {
      const out = await fn();
      if (after) after(out);
      reload();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  if (data.error?.status === 404) {
    return (
      <Page crumbs={[['Synthetics'], ['Probes', '/probes'], ['Not found']]}>
        <Empty icon={CircleAlert} title="This probe does not exist" action={<Link className="btn" to="/probes">All probes</Link>}>It may have been deleted.</Empty>
      </Page>
    );
  }
  const p = data.data?.probe;
  const d = data.data?.detail;
  const mod = data.data?.module;
  if (!p) {
    return <Page crumbs={[['Synthetics'], ['Probes', '/probes'], ['…']]}><ErrorText error={data.error} /><Loading rows={8} /></Page>;
  }
  const st = probeState({ ...p, summary: { recent: [] } });
  const days = certDays(p.last_cert_expiry);
  const step = d?.step_s || 60;
  // Every bucket of the range, so the time axis is the range picked (empty
  // buckets are gaps), not a few steps around the data.
  const cells = d ? fillBuckets(d.buckets, d.from, d.to, d.step_s) : [];
  const latency = cells.map((b) => [Date.parse(b.at) / 1000, b.p95_ms ?? null]);
  const avg = cells.map((b) => [Date.parse(b.at) / 1000, b.avg_ms ?? null]);
  const fails = cells.map((b) => [Date.parse(b.at) / 1000, b.checks ? b.failures : null]);
  const phases = phaseSeries(cells);
  const incidents = d?.incidents || [];
  const openIncident = incidents.find((i) => !i.end);

  const remove = () => {
    if (!window.confirm(`Delete the probe "${p.name}" and its history?`)) return;
    act(() => api.deleteProbe(p.id), () => navigate('/probes'));
  };
  const addAlert = () => act(() => api.createAlert({
    name: `${p.name} is down`, kind: 'probe', op: '>=', threshold: 2, window_s: 300, for_s: 0, severity: 'critical', environment: '', enabled: true,
    config: { probe: p.id, metric: 'failures' },
  }), () => { alerts.reload(); setNotice('Alert created: it fires after 2 failed checks in a row. Tune it on the Alerts page.'); });

  return (
    <Page crumbs={[['Synthetics'], ['Probes', '/probes'], [p.name]]}
      actions={<>
        <Segmented value={range} onChange={setRange} options={RANGES.map(([v]) => [v, v])} />
        <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
      </>}>
      <PageHeader
        title={p.name}
        badge={<span className={`badge ${STATE_KIND[st] === 'neutral' ? '' : STATE_KIND[st]}`}>{STATE_LABEL[st]}</span>}
        meta={<span className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="probe-target">{p.target}</span>
          <span className="tag">{PROBER_LABEL[mod?.prober] || '?'}</span>
          <span className="tag">{p.module}</span>
          <span className="subtle small">every {every(p.interval_s)}, timeout {p.timeout_s} s</span>
          {p.environment && <span className="tag">{p.environment}</span>}
          {Object.keys(p.labels || {}).length > 0 && <span className="subtle small mono">{labelsText(p.labels)}</span>}
        </span>}
        actions={<div className="row" style={{ gap: 6 }}>
          <button className="btn" disabled={ro || busy || !p.enabled} title={roReason || 'Check now and store the result'} onClick={() => act(() => api.runProbe(p.id), (r) => setOpen(r))}>{busy ? <span className="spinner" /> : <Play />}Run now</button>
          <button className="btn" disabled={ro || busy} onClick={() => act(() => api.setProbeEnabled(p.id, !p.enabled))}><Timer />{p.enabled ? 'Pause' : 'Resume'}</button>
          <button className="btn" disabled={ro} onClick={() => setEditing(!editing)}><Pencil />Edit</button>
          <button className="btn danger" disabled={ro || busy} onClick={remove}><Trash2 />Delete</button>
        </div>} />
      <ErrorText error={err || data.error} />
      {notice && <div style={{ marginBottom: 16 }}><Banner kind="ok">{notice}</Banner></div>}
      {openIncident && (
        <div style={{ marginBottom: 16 }}>
          <Banner kind="error">Down since {time(openIncident.start)} ({duration(openIncident.duration_s)}, {openIncident.checks} failed checks): {openIncident.error}</Banner>
        </div>
      )}
      {!p.enabled && <div style={{ marginBottom: 16 }}><Banner kind="info">Paused: no checks run until you resume it.</Banner></div>}

      {editing && modules.data && (
        <Card title="Edit probe" style={{ marginBottom: 16 }}>
          <ProbeForm initial={p} modules={modules.data} limits={limits.data} onCancel={() => setEditing(false)}
            onSaved={() => { setEditing(false); setNotice('Saved. A changed target or module starts a new history.'); reload(); }} />
        </Card>
      )}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Percent} label={`Uptime, ${range}`} value={<span style={{ color: uptimeKind(d?.uptime) ? `var(--${uptimeKind(d?.uptime)})` : undefined }}>{uptimeText(d?.uptime)}</span>}
          unit={d ? `${d.checks - d.failures} of ${d.checks} checks` : undefined} loading={data.loading && !d} />
        <Kpi icon={Gauge} label="Response time" value={d?.p50_ms != null ? ms(d.p50_ms) : '—'} unit={d?.p95_ms != null ? `p50, p95 ${ms(d.p95_ms)}, p99 ${ms(d.p99_ms)}` : 'p50'} loading={data.loading && !d} />
        <Kpi icon={Clock} label="Downtime" value={duration(d?.downtime_s || 0)} unit={`${incidents.length} incident${incidents.length === 1 ? '' : 's'}`} loading={data.loading && !d} />
        <Kpi icon={Lock} label="Certificate" value={days == null ? '—' : days < 0 ? 'Expired' : `${days} days`}
          unit={days == null ? 'no TLS seen' : `until ${new Date(p.last_cert_expiry).toLocaleDateString()}`} loading={data.loading && !d} />
      </div>

      <Card title="Availability" hint={`${range}, each cell ${duration(step)}; hover for details`} style={{ marginBottom: 16 }}>
        {d?.buckets?.length ? <StatusStrip cells={cells} kind="bucket" tall /> : <span className="subtle small">No checks in this range yet.</span>}
        <div className="row small" style={{ gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
          {['24h', '7d', '30d'].map((k) => (
            <span key={k} className="row" style={{ gap: 6 }}>
              <span className="subtle">Uptime {k}</span>
              <span className={`badge ${uptimeKind(d?.uptimes?.[k])}`}>{uptimeText(d?.uptimes?.[k])}</span>
            </span>
          ))}
          <span className="row" style={{ gap: 6 }}><span className="subtle">Last check</span>{p.last_run_at ? `${ago(p.last_run_at)}, ${p.last_success ? 'up' : 'down'}` : 'not yet'}</span>
          {p.state_since && <span className="row" style={{ gap: 6 }}><span className="subtle">{p.last_success ? 'Up' : 'Down'} for</span>{duration((Date.now() - Date.parse(p.state_since)) / 1000)}</span>}
        </div>
      </Card>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title="Response time" hint="passed checks, per bucket">
          {d && d.checks > 0 && d.checks === d.failures && <span className="subtle small">No passed check in this range: nothing to time.</span>}
          <TimeChart step={step} fill={false} format={ms} height={220} series={[
            { name: 'p95', points: latency, color: '--c1' },
            { name: 'average', points: avg, color: '--c3' },
          ]} />
        </Card>
        <Card title="Where the time goes" hint="average of each phase">
          {phases.length ? <TimeChart step={step} stacked format={ms} height={220} series={phases} /> : <span className="subtle small">No phases recorded yet.</span>}
        </Card>
      </div>

      <div className="grid g2" style={{ marginBottom: 16, alignItems: 'start' }}>
        <Card title="Incidents" hint="consecutive failed checks">
          {incidents.length === 0 ? <span className="subtle small">No failures in this range.</span> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first">Started</th><th>Lasted</th><th className="right">Checks</th><th className="last">First error</th></tr></thead>
                <tbody>
                  {incidents.map((i) => (
                    <tr key={i.start}>
                      <td className="first nowrap">{time(i.start)}</td>
                      <td>{i.end ? duration(i.duration_s) : <span className="badge error">ongoing, {duration(i.duration_s)}</span>}</td>
                      <td className="right num">{i.checks}</td>
                      <td className="last small" style={{ maxWidth: 320 }}>{i.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {fails.some(([, v]) => v > 0) && <div style={{ marginTop: 12 }}><TimeChart step={step} format={(v) => String(Math.round(v))} height={110} legend={false} series={[{ name: 'failed checks', points: fails, color: '--error' }]} /></div>}
        </Card>
        <div className="stack" style={{ gap: 16 }}>
          <Card title="Module" actions={<Link className="btn sm" to="/probe-modules">Modules</Link>}>
            {mod ? (
              <dl className="kv">
                <dt>Name</dt><dd><span className="mono">{mod.name}</span> {mod.builtin ? <span className="tag">built-in</span> : <span className="tag">custom</span>}</dd>
                <dt>Prober</dt><dd>{PROBER_LABEL[mod.prober]}</dd>
                <dt>Checks</dt><dd>{moduleSummary(mod)}</dd>
                {mod.description && <><dt>About</dt><dd>{mod.description}</dd></>}
              </dl>
            ) : <span className="subtle small">The module {p.module} no longer exists: checks fail until you pick another.</span>}
          </Card>
          {alertsOn && <Card title="Alerts" actions={!ro && <button className="btn sm" disabled={busy} onClick={addAlert}><Plus />Alert when down</button>}>
            {(alerts.data || []).length === 0 ? <span className="subtle small">No alert watches this probe. Add one to be told when it goes down; you can also alert on uptime or latency from the Alerts page.</span> : (
              <div className="stack-sm">
                {alerts.data.map((a) => (
                  <div key={a.id} className="row-between">
                    <span className="row" style={{ gap: 8 }}><Bell size={14} /><ModuleLink to={`/alerts/${a.id}`}>{a.name}</ModuleLink></span>
                    <span className={`badge ${ALERT_KIND[a.status?.state] || ''}`}>{ALERT_LABEL[a.status?.state] || 'Not evaluated'}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>}
        </div>
      </div>

      <Card tight title="Checks" hint="newest first, click one for its details"
        actions={<Segmented value={failuresOnly ? 'fail' : 'all'} onChange={(v) => setFailuresOnly(v === 'fail')} options={[['all', 'All'], ['fail', 'Failures']]} />}>
        {results.loading && !results.data ? <Loading rows={5} /> : (results.data || []).length === 0 ? (
          <Empty icon={Clock} title={failuresOnly ? 'No failed checks in this range' : 'No checks in this range'} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Time</th><th>Result</th><th className="right">Duration</th><th>Status</th><th>Address</th><th className="last">Error</th></tr></thead>
              <tbody>
                {results.data.map((r) => {
                  const on = open?.at === r.at;
                  return [
                    <tr key={r.at} className="clickable" onClick={() => setOpen(on ? null : r)}>
                      <td className="first nowrap">{time(r.at)}</td>
                      <td>{r.success ? <span className="badge ok">up</span> : <span className="badge error">down</span>}</td>
                      <td className="right num">{ms(r.duration_ms)}</td>
                      <td className="mono">{r.status_code || r.info?.rcode || (r.info?.sent ? `${r.info.received}/${r.info.sent}` : '—')}</td>
                      <td className="mono small">{r.ip || '—'}</td>
                      <td className="last small" style={{ maxWidth: 380, color: r.success ? undefined : 'var(--error)' }}>{r.error}</td>
                    </tr>,
                    on && <tr key={`${r.at}-d`}><td colSpan={6} className="first last" style={{ background: 'var(--surface-2)' }}><ResultView result={r} /></td></tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && !(results.data || []).some((r) => r.at === open.at) && (
        <Card title="Latest run" style={{ marginTop: 16 }} actions={<button className="btn sm ghost" onClick={() => setOpen(null)}>Close</button>}><ResultView result={open} target={p.target} /></Card>
      )}
    </Page>
  );
}
