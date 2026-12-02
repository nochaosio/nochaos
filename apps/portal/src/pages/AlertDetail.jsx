import { ArrowUpRight, BellOff, Pencil, RefreshCw } from '../components/icons.jsx';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, ErrorText, Kpi, Loading, ModuleLink, PageHeader, useModuleOn } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { describe, describeNotify, formatValue, KINDS, LLM_METRICS, PROBE_METRICS, probeNames, SLO_METRICS, sloNames } from '../lib/alerts.js';
import { useMe } from '../lib/context.jsx';
import { can } from '../lib/roles.js';
import { useAsync, usePoll } from '../lib/hooks.js';
import { isMuted, StateBadge, Timeline } from './Alerts.jsx';
import ViewAsCode from '../components/ViewAsCode.jsx';

/** Where to investigate the data behind a rule. */
function explore(v) {
  const env = v.environment ? `env=${encodeURIComponent(v.environment)}` : '';
  switch (v.kind) {
    case 'apm': return [`/services/${encodeURIComponent(v.config.service)}${env ? `?${env}` : ''}`, `Service ${v.config.service}`];
    case 'events': return [`/events${v.config.event_type ? `?type=${encodeURIComponent(v.config.event_type)}` : ''}`, 'Event explorer'];
    case 'logs': return ['/logs', 'Log explorer'];
    case 'probe': return [`/probes/${encodeURIComponent(v.config.probe)}`, 'Open the probe'];
    case 'heartbeat': return ['/heartbeats', 'Heartbeats'];
    case 'slo': return [`/slos/${encodeURIComponent(v.config.slo)}`, 'Open the SLO'];
    case 'llm': {
      const q = new URLSearchParams();
      if (v.environment) q.set('env', v.environment);
      if (v.config.service) q.set('service', v.config.service);
      if (v.config.model) q.set('model', v.config.model);
      const qs = q.toString();
      return [`/llm${qs ? `?${qs}` : ''}`, 'AI overview'];
    }
    default: return ['/metrics', 'Metrics explorer'];
  }
}

const MUTE_FOR = [[60, '1 hour'], [240, '4 hours'], [1440, '24 hours'], [10080, '7 days']];

/** Mute notifications for a while (deploys, maintenance): the rule keeps evaluating. */
function MuteControl({ v, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const run = async (fn) => {
    setBusy(true); setErr(null);
    try { await fn(); onChange(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  if (isMuted(v)) {
    return <button type="button" className="btn" disabled={busy} onClick={() => run(() => api.unmuteAlert(v.id))}><BellOff />Unmute</button>;
  }
  return (
    <>
      <select className="input" style={{ width: 'auto' }} aria-label="Mute notifications" value="" disabled={busy}
        onChange={(e) => e.target.value && run(() => api.muteAlert(v.id, Number(e.target.value)))}>
        <option value="">Mute notifications…</option>
        {MUTE_FOR.map(([m, l]) => <option key={m} value={m}>for {l}</option>)}
      </select>
      {err && <span className="small" style={{ color: 'var(--error)' }}>{err.message}</span>}
    </>
  );
}

export default function AlertDetail() {
  const { id } = useParams();
  const { me } = useMe();
  const rule = usePoll(() => api.alert(id), 15000, [id]);
  const history = usePoll(() => api.alertHistory(id), 15000, [id]);
  const v = rule.data;
  // Probe names come from the synthetics module: asked only while it is on.
  const synthetics = useModuleOn('synthetics');
  const probeNamesById = useAsync(() => (synthetics ? probeNames(v ? [v] : [], api.probes) : Promise.resolve({})), [v?.kind, synthetics]).data || {};
  // SLO names, for slo rules (the slo module).
  const sloOn = useModuleOn('slo');
  const sloNamesById = useAsync(() => (sloOn ? sloNames(v ? [v] : [], () => api.slos({ range: '1h' })) : Promise.resolve({})), [v?.kind, sloOn]).data || {};
  const names = { ...probeNamesById, ...sloNamesById };
  const channels = useAsync(() => api.channels().catch(() => []), []).data || [];
  const reload = () => { rule.reload(); history.reload(); };
  return (
    <Page crumbs={[['Alerting'], ['Alerts', '/alerts'], [v?.name || '…']]} actions={<button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>}>
      <ErrorText error={rule.error} />
      {rule.loading && !v ? <Loading rows={8} /> : v && (
        <div className="stack">
          <PageHeader title={v.name} meta={<span className="cond">{describe(v, names)}</span>}
            badge={<><StateBadge status={v.status} enabled={v.enabled} /><span className={`sev ${v.severity}`}>{v.severity}</span></>}
            actions={<>
              <ModuleLink className="btn" to={explore(v)[0]}><ArrowUpRight />{explore(v)[1]}</ModuleLink>
              {can(me, 'member') && <MuteControl v={v} onChange={reload} />}
              <ViewAsCode kind={v.kind === 'heartbeat' ? 'Heartbeat' : 'AlertRule'} id={v.id} label="As code" />
              {can(me, 'member') && <Link className="btn primary" to={`/alerts/${v.id}/edit`}><Pencil />Edit</Link>}
            </>} />
          {!v.enabled && <Banner kind="info"><BellOff size={14} style={{ verticalAlign: -2 }} /> This alert is disabled: it is not evaluated.</Banner>}
          {v.enabled && isMuted(v) && <Banner kind="info"><BellOff size={14} style={{ verticalAlign: -2 }} /> Notifications are muted until {date(v.muted_until)}. The alert is still evaluated and its history recorded; nobody is told.</Banner>}
          {v.status?.state === 'error' && <Banner kind="warn">The last evaluation failed: <span className="mono small">{v.status.message}</span></Banner>}
          {v.status?.state === 'nodata' && <Banner kind="info">{v.kind === 'probe' ? 'The probe has no checks yet, is paused, or was deleted.' : v.kind === 'llm' ? 'No model calls in the window, so there is no rate or latency to judge.' : v.kind === 'slo' ? 'The SLO has no traffic in its window, so there is no burn rate to judge.' : 'The query returned no data. Check that the service or metric still reports, or adjust the query.'}</Banner>}
          <div className="grid g4">
            <Kpi label="Current value" value={v.status ? formatValue(v, v.status.value) : '—'} />
            <Kpi label="Threshold" value={`${v.op} ${formatValue(v, v.threshold)}`} />
            <Kpi label="In this state since" value={<span style={{ fontSize: 16 }}>{v.status ? ago(v.status.since) : '—'}</span>} />
            <Kpi label="Last evaluated" value={<span style={{ fontSize: 16 }}>{v.status ? ago(v.status.last_eval) : 'pending'}</span>} />
          </div>
          <div className="grid g3" style={{ alignItems: 'start' }}>
            <Card className="span2" tight title="History" hint="state changes, newest first">
              <Timeline items={history.data} rule={v} />
            </Card>
            <Card title="Definition">
              <dl className="kv">
                <dt>Type</dt><dd>{KINDS.find((k) => k.id === v.kind)?.label}</dd>
                {v.kind === 'apm' && <><dt>Service</dt><dd className="mono">{v.config.service}{v.config.operation ? `, ${v.config.operation}` : ''}</dd><dt>Metric</dt><dd>{v.config.metric}</dd></>}
                {(v.kind === 'metrics' || v.kind === 'logs') && <><dt>Query</dt><dd className="mono small" style={{ wordBreak: 'break-all' }}>{v.config.query}</dd></>}
                {v.kind === 'probe' && <><dt>Probe</dt><dd><ModuleLink to={`/probes/${v.config.probe}`}>{names[v.config.probe] || v.config.probe}</ModuleLink></dd><dt>Watch</dt><dd>{PROBE_METRICS.find((m) => m.id === v.config.metric)?.label || v.config.metric}</dd></>}
                {v.kind === 'llm' && <><dt>Watch</dt><dd>{LLM_METRICS.find((m) => m.id === v.config.metric)?.label || v.config.metric}</dd><dt>Service</dt><dd className="mono">{v.config.service || 'all'}</dd><dt>Model</dt><dd className="mono">{v.config.model || 'all'}</dd></>}
                {v.kind === 'slo' && <><dt>SLO</dt><dd><ModuleLink to={`/slos/${v.config.slo}`}>{names[v.config.slo] || v.config.slo}</ModuleLink></dd><dt>Watch</dt><dd>{SLO_METRICS.find((m) => m.id === v.config.metric)?.label || v.config.metric}</dd></>}
                {v.kind === 'events' && <><dt>Event type</dt><dd className="mono">{v.config.event_type || 'any'}</dd>{v.config.search && <><dt>Containing</dt><dd>{v.config.search}</dd></>}</>}
                <dt>Environment</dt><dd>{v.environment || 'all'}</dd>
                {!(v.kind === 'probe' && v.config.metric === 'failures') && v.kind !== 'slo' && <><dt>Window</dt><dd>{v.window_s >= 3600 ? `${v.window_s / 3600} h` : `${v.window_s / 60} min`}</dd></>}
                <dt>Fire after</dt><dd>{v.for_s ? `${v.for_s / 60} min` : 'immediately'}</dd>
                <dt>Notifications</dt><dd>{describeNotify(v, channels)}</dd>
                <dt>Updated</dt><dd title={date(v.updated_at)}>{ago(v.updated_at)}</dd>
              </dl>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
