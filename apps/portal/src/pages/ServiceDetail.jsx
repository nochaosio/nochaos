import { Activity, ChartLine, Gauge, LayoutGrid, ListTree, Network, Percent, RefreshCw, ScrollText, Search, Timer, Waypoints } from '../components/icons.jsx';
import CorrelatedLogs from '../components/CorrelatedLogs.jsx';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart, { Histogram } from '../components/TimeChart.jsx';
import { ApdexBadge, Banner, Card, ErrorText, Kpi, Loading, ModuleLink, PageHeader, Segmented, healthOf, useModuleOn } from '../components/ui.jsx';
import { ms, pct, rate } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useAsync, useDebounced, usePoll } from '../lib/hooks.js';
import { deploymentMarkers, versionTransition, verdictKind, verdictLabel } from '../lib/deployments.js';
import L1Map from '../components/L1Map.jsx';
import { serviceDashboard } from '../lib/dashboards.js';
import { ExplorerSwitch, NativeDashboard, usePhone } from '../components/NativeExplore.jsx';
import { EmbeddedGrafana } from './Embedded.jsx';
import { TraceExplorer } from './Traces.jsx';
import { ErrorRate, SortHeader } from './Services.jsx';

const ENDPOINT_COLS = [
  { key: 'endpoint', label: 'Endpoint', align: 'left' },
  { key: 'rps', label: 'Requests', align: 'right' },
  { key: 'error_rate', label: 'Error rate', align: 'right' },
  { key: 'p50_ms', label: 'p50', align: 'right' },
  { key: 'p95_ms', label: 'p95', align: 'right' },
  { key: 'p99_ms', label: 'p99', align: 'right' },
  { key: 'apdex', label: 'Apdex', align: 'right' },
];

function Endpoints({ rows, name, range, compact }) {
  const [sort, setSort] = useState(['rps', -1]);
  const sorted = useMemo(() => {
    const [k, d] = sort;
    return [...rows].sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * d).slice(0, compact ? 8 : undefined);
  }, [rows, sort, compact]);
  const link = useLinkWithFilters();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {ENDPOINT_COLS.map((c, i) => <SortHeader key={c.key} col={c} sort={sort} setSort={setSort} className={i === 0 ? 'first' : ''} />)}
            <th className="right last" />
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.endpoint}>
              <td className="first"><span className="row"><span className={`dot ${healthOf(r)}`} /><span className="mono ellipsis" style={{ maxWidth: 360 }}>{r.endpoint}</span></span></td>
              <td className="right num">{rate(r.rps)} <span className="subtle">req/s</span></td>
              <td className="right"><ErrorRate value={r.error_rate} /></td>
              <td className="right num">{ms(r.p50_ms)}</td>
              <td className="right num">{ms(r.p95_ms)}</td>
              <td className="right num">{ms(r.p99_ms)}</td>
              <td className="right"><ApdexBadge value={r.apdex} /></td>
              <td className="right last"><Link className="btn sm ghost" to={link(`/services/${encodeURIComponent(name)}?tab=traces&operation=${encodeURIComponent(r.endpoint)}`)}><Waypoints />Traces</Link></td>
            </tr>
          ))}
          {sorted.length === 0 && <tr><td colSpan={8} className="first muted" style={{ height: 80, textAlign: 'center' }}>No endpoints in this range.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

// "Logs" is the service's log lines, each linked to its trace. "Metrics &
// logs" is the Grafana RED dashboard scoped to the service.
const TABS = [['overview', 'Overview', ChartLine], ['endpoints', 'Endpoints', ListTree], ['traces', 'Traces', Waypoints], ['logs', 'Logs', ScrollText], ['dashboard', 'Metrics & logs', LayoutGrid]];

// ServiceLogs: newest log lines of the service with a link to each line's
// trace, and how many of its lines carry a trace id at all.
function ServiceLogs({ name, range, env }) {
  const [severity, setSeverity] = useState('');
  const [traced, setTraced] = useState(false);
  const [text, setText] = useState('');
  const q = useDebounced(text, 400);
  const res = useAsync(() => api.serviceLogs(name, { range, env, severity, traced: traced ? 'true' : '', q }), [name, range, env, severity, traced, q]);
  const d = res.data;
  return (
    <div className="stack">
      {d?.enabled === false ? <Banner>Logs are not turned on for this account.</Banner> : d && d.total > 0 && (
        <Banner kind={d.trace_coverage >= 0.9 ? 'info' : 'warn'}>
          <span data-testid="trace-coverage">{pct(d.trace_coverage)} of this service's {Math.round(d.total).toLocaleString()} log lines in the range carry a trace id.</span>
          {d.trace_coverage < 0.9 && ' Lines without one cannot link to their trace: use the OpenTelemetry log bridge of your SDK, or write trace_id on each record.'}
        </Banner>
      )}
      <Card tight>
        <div className="row" style={{ padding: 12, gap: 10, flexWrap: 'wrap' }}>
          <Segmented options={[['', 'All levels'], ['ERROR', 'Errors'], ['WARN', 'Warnings']]} value={severity} onChange={setSeverity} />
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={traced} onChange={(e) => setTraced(e.target.checked)} />Only lines with a trace</label>
          <label className="row" style={{ gap: 6 }}>
            <Search size={14} />
            <input className="input" style={{ width: 240 }} placeholder="Text in the message" aria-label="Text in the message" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
      </Card>
      <ErrorText error={res.error} />
      <Card tight title="Newest log lines" hint="at most 200, click a trace to open it">
        {res.loading && !d ? <Loading rows={6} /> : <CorrelatedLogs rows={d?.logs || []} showTrace withDate empty="No log lines of this service match in this range." />}
      </Card>
    </div>
  );
}

export default function ServiceDetail() {
  const { name } = useParams();
  const [params, setParams] = useSearchParams();
  const phone = usePhone();
  // The Logs tab reads the logs module and the dashboard tab the metrics
  // module (dashboards and the metric queries): each shows only while its
  // module is on.
  const logsOn = useModuleOn('logs');
  const metricsOn = useModuleOn('metrics');
  const tabs = TABS.filter(([id]) => (id !== 'logs' || logsOn) && (id !== 'dashboard' || metricsOn));
  const rawTab = params.get('tab') || 'overview';
  const tab = tabs.some(([id]) => id === rawTab) ? rawTab : 'overview';
  const { range, env } = useFilters();
  const link = useLinkWithFilters();
  const { data, error, loading, reload } = usePoll(() => api.redService(name, range, env), 30000, [name, range, env]);
  const s = data?.series;
  // Deployments of this service (Flink trace-analytics): markers on the charts.
  // Deployments is a module of its own (off unless a flag turns it on).
  const deploymentsOn = useModuleOn('deployments');
  const deps = usePoll(() => (deploymentsOn ? api.deployments({ range, env, service: name }).catch(() => []) : Promise.resolve([])), 60000, [name, range, env, deploymentsOn]);
  const markers = useMemo(() => deploymentMarkers(deps.data || []), [deps.data]);
  // Level-1 dependencies: only direct callers and callees of this service.
  const graph = usePoll(() => api.serviceGraph({ range, env, service: name, depth: 1, direction: 'both' }).catch(() => null), 30000, [name, range, env]);
  const last = (n) => {
    const p = s?.[n]?.points || [];
    return p.length ? p[p.length - 1][1] : NaN;
  };
  const totals = useMemo(() => {
    const e = data?.endpoints || [];
    const rps = e.reduce((a, r) => a + r.rps, 0);
    const err = rps ? e.reduce((a, r) => a + r.rps * r.error_rate, 0) / rps : 0;
    return { rps, err };
  }, [data]);
  const setTab = (t) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    if (t !== 'traces') for (const k of ['operation', 'start', 'end', 'errors', 'minDuration']) next.delete(k);
    setParams(next, { replace: true });
  };
  // A click on a chart opens the traces of that moment (one chart step on
  // each side), the error ones from the errors chart and the ones slower
  // than that moment's p95 from the latency chart.
  const pickAt = (extra) => (ts) => {
    const st = data?.step_seconds || 60;
    const next = new URLSearchParams(params);
    for (const k of ['operation', 'errors', 'minDuration']) next.delete(k);
    next.set('tab', 'traces');
    next.set('start', String(Math.floor(ts - st)));
    next.set('end', String(Math.ceil(ts + st)));
    for (const [k, v] of Object.entries(extra(ts))) if (v) next.set(k, v);
    setParams(next);
  };
  const p95At = (ts) => {
    const pt = (s?.p95?.points || []).find((p) => p[0] === ts);
    return pt && pt[1] > 0 ? `${Math.floor(pt[1])}ms` : '';
  };

  return (
    <Page flush={tab === 'dashboard' && !phone}
      crumbs={[['APM'], ['Services', '/services'], [name]]}
      actions={<><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <div>
        <PageHeader
          title={name}
          badge={env && <span className="tag">{env}</span>}
          subtitle="Server and consumer spans, RED metrics and latency distribution."
          actions={metricsOn && <button type="button" className="btn" onClick={() => setTab('dashboard')}><LayoutGrid />Metrics & logs</button>}
        />
        <nav className="tabs">
          {tabs.map(([id, label, Icon]) => (
            <button key={id} type="button" className={tab === id ? 'on' : ''} onClick={() => setTab(id)}><Icon />{label}</button>
          ))}
        </nav>
      </div>
      <ErrorText error={error} />

      {tab === 'overview' && (loading && !data ? <Loading rows={8} /> : (
        <div className="stack">
          <div className="grid g4">
            <Kpi icon={Activity} label="Throughput" value={rate(totals.rps)} unit="req/s" spark={s?.rps.points} />
            <Kpi icon={Percent} label="Error rate" value={pct(totals.err)} spark={s?.err.points} sparkColor="var(--error)" />
            <Kpi icon={Timer} label="Latency p95 (latest)" value={ms(last('p95'))} spark={s?.p95.points} sparkColor="var(--c2)" />
            <Kpi icon={Gauge} label="Apdex (latest)" value={Number.isFinite(last('apdex')) ? last('apdex').toFixed(2) : '—'} spark={s?.apdex?.points} sparkColor="var(--ok)" />
          </div>
          <Card title="Service map (level 1)" hint="direct callers and callees only" tight
            actions={<Link className="btn sm" to={link(`/service-map?service=${encodeURIComponent(name)}&depth=1`)}><Network />Full map</Link>}>
            {graph.loading && !graph.data ? <Loading rows={3} /> : <L1Map name={name} data={graph.data} />}
          </Card>
          <div className="grid g3">
            <Card title="Requests" hint="req/s, click for traces"><TimeChart step={data?.step_seconds} series={[{ name: 'requests', points: s?.rps.points || [] }]} format={rate} height={200} markers={markers} onPick={pickAt(() => ({}))} pickHint="Click: traces of this moment" /></Card>
            <Card title="Errors" hint="% of requests, click for error traces"><TimeChart step={data?.step_seconds} series={[{ name: 'error rate', points: s?.err.points || [], color: '--error' }]} format={(v) => pct(v)} height={200} markers={markers} onPick={pickAt(() => ({ errors: 'true' }))} pickHint="Click: error traces of this moment" /></Card>
            <Card title="Latency" hint="percentiles, click for slow traces">
              <TimeChart step={data?.step_seconds} fill={false} format={ms} height={200} markers={markers} onPick={pickAt((ts) => ({ minDuration: p95At(ts) }))} pickHint="Click: traces slower than p95 here" series={[
                { name: 'p50', points: s?.p50.points || [], color: '--c3' },
                { name: 'p95', points: s?.p95.points || [], color: '--c2' },
                { name: 'p99', points: s?.p99.points || [], color: '--c4' },
              ]} />
            </Card>
          </div>
          <div className="grid g3">
            <Card title="Latency distribution" hint="requests per bucket" className="span2">
              <Histogram buckets={data?.distribution || []} format={(v) => (v >= 1000 ? `${v / 1000}s` : `${v}ms`)} height={200} />
            </Card>
            <Card title="Apdex" hint="T = 500 ms"><TimeChart step={data?.step_seconds} series={[{ name: 'apdex', points: s?.apdex?.points || [], color: '--ok' }]} format={(v) => v.toFixed(2)} yMax={1} height={200} /></Card>
          </div>
          {(deps.data || []).length > 0 && (
            <Card title="Deployments" hint="dashed lines on the charts" tight>
              <table className="table">
                <tbody>
                  {deps.data.slice(0, 5).map((d) => (
                    <tr key={d.id}>
                      <td className="first mono">{versionTransition(d)}</td>
                      <td>{d.environment ? <span className="tag">{d.environment}</span> : <span className="subtle">—</span>}</td>
                      <td className="muted">{new Date(d.started_at).toLocaleString()}</td>
                      <td><span className={`badge ${verdictKind(d.verdict)}`}>{verdictLabel(d.verdict)}</span></td>
                      <td className="right last"><ModuleLink className="btn sm ghost" to={link(`/deployments/${d.id}`)}>Details</ModuleLink></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Card title="Top endpoints" hint="by throughput" tight actions={<button className="btn sm" onClick={() => setTab('endpoints')}>All endpoints</button>}>
            <Endpoints rows={data?.endpoints || []} name={name} range={range} compact />
          </Card>
        </div>
      ))}

      {tab === 'endpoints' && (
        <Card title={`${data?.endpoints?.length || 0} endpoints`} hint="grouped by span name" tight>
          {loading && !data ? <Loading rows={6} /> : <Endpoints rows={data?.endpoints || []} name={name} range={range} />}
        </Card>
      )}

      {tab === 'traces' && <TraceExplorer key={[name, params.get('operation'), params.get('start'), params.get('errors'), params.get('minDuration')].join('|')} fixedService={name} initialOperation={params.get('operation') || ''} />}
      {tab === 'logs' && <ServiceLogs name={name} range={range} env={env} />}
      {tab === 'dashboard' && !phone && <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}><ExplorerSwitch /></div>}
      {tab === 'dashboard' && <EmbeddedGrafana key={`${name}|${env}|${range}`} src={serviceDashboard({ service: name, env, range })}
        mobile={<NativeDashboard uid="oop-red" vars={{ service: name, ...(env ? { env } : {}) }} grafanaUrl={serviceDashboard({ service: name, env, range })} />} />}
    </Page>
  );
}
