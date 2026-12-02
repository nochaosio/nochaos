import { Bug, RefreshCw, Search, Waypoints } from '../components/icons.jsx';
import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart, { Sparkline } from '../components/TimeChart.jsx';
import { Card, CodeBlock, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction } from '../components/ui.jsx';
import { ago, count, date } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useAsync, useParamState, usePoll } from '../lib/hooks.js';

export default function Errors() {
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  // Text filter and service (the map's "Errors" link) live in the URL, so a filtered view can be shared.
  const [q, setQ] = useParamState('q');
  const [service, setService] = useParamState('service');
  const { data, error, loading, reload } = usePoll(() => api.errors(range, env), 30000, [range, env]);
  const rows = useMemo(() => (data || []).filter((g) => (!service || g.service === service) && `${g.service} ${g.type} ${g.message}`.toLowerCase().includes(q.toLowerCase())), [data, q, service]);
  const total = rows.reduce((a, g) => a + g.in_range, 0);
  const services = new Set(rows.map((g) => g.service)).size;

  return (
    <Page crumbs={[['APM'], ['Errors']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Errors" subtitle="Error spans grouped by service, exception type and message (ids and numbers are normalized)." />
      <ErrorText error={error} />
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kpi icon={Bug} label="Error groups" value={count(rows.length)} />
        <Kpi icon={Bug} label="Occurrences in range" value={count(total)} />
        <Kpi icon={Bug} label="Affected services" value={count(services)} />
      </div>
      <Card tight title="Error groups" hint={service ? <>service {service} <button type="button" className="btn ghost sm" onClick={() => setService('')}>Show all services</button></> : 'most frequent first'}
        actions={<div className="input-icon" style={{ width: 280 }}><Search /><input className="input" placeholder="Filter by service, type or message" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
        {loading && !data ? <Loading rows={8} /> : rows.length === 0 && (data || []).length > 0 ? (
          <Empty icon={Search} title="No error group matches the filter">There are errors in this range; clear or change the filter to see them.</Empty>
        ) : rows.length === 0 ? (
          <Empty icon={Bug} title="No errors in this range">Error spans (status ERROR) and their exception events show up here, grouped.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Error</th><th>Service</th><th>Env</th><th style={{ width: 110 }}>Trend</th><th className="right">Count</th><th>Last seen</th><th className="last">First seen</th></tr></thead>
              <tbody>
                {rows.map((g) => (
                  <tr key={g.fingerprint} {...rowAction(() => navigate(link(`/errors/${g.fingerprint}`)))}>
                    <td className="first" style={{ maxWidth: 520 }}>
                      <div className="strong ellipsis" style={{ fontWeight: 600, color: 'var(--error)' }}>{g.type}</div>
                      <div className="muted ellipsis small mono">{g.message}</div>
                    </td>
                    <td><span className="row" style={{ gap: 6 }}><span className="strong" style={{ fontWeight: 500 }}>{g.service}</span><span className="subtle small mono ellipsis" style={{ maxWidth: 140 }}>{g.operation}</span></span></td>
                    <td>{g.environment ? <span className="tag">{g.environment}</span> : <span className="subtle">—</span>}</td>
                    <td><Sparkline points={g.spark} width={100} height={22} color="var(--error)" /></td>
                    <td className="right num strong" style={{ fontWeight: 600 }}>{count(g.in_range)}</td>
                    <td className="muted" title={date(g.last_seen)}>{ago(g.last_seen)}</td>
                    <td className="last muted" title={date(g.first_seen)}>{ago(g.first_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

export function ErrorDetail() {
  const { fp } = useParams();
  const link = useLinkWithFilters();
  const { data: g, error, loading } = useAsync(() => api.errorGroup(fp), [fp]);
  return (
    <Page crumbs={[['APM'], ['Errors', '/errors'], [g?.type || fp]]}>
      <ErrorText error={error} />
      {loading && !g ? <Loading rows={8} /> : g && (
        <div className="stack">
          <PageHeader title={<span style={{ color: 'var(--error)' }}>{g.type}</span>} meta={<span className="mono">{g.message}</span>}
            badge={g.environment && <span className="tag">{g.environment}</span>}
            actions={<>
              <Link className="btn" to={link(`/services/${encodeURIComponent(g.service)}${g.environment ? `?env=${encodeURIComponent(g.environment)}` : ''}`)}>Service {g.service}</Link>
              <Link className="btn" to={link(`/traces?service=${encodeURIComponent(g.service)}&operation=${encodeURIComponent(g.operation)}&errors=true`)}><Waypoints />Error traces</Link>
            </>} />
          <div className="grid g4">
            <Kpi label="Total occurrences" value={count(g.total)} />
            <Kpi label="Service / operation" value={<span style={{ fontSize: 16 }}>{g.service}<span className="subtle mono" style={{ fontSize: 12 }}> {g.operation}</span></span>} />
            <Kpi label="First seen" value={<span style={{ fontSize: 16 }}>{ago(g.first_seen)}</span>} />
            <Kpi label="Last seen" value={<span style={{ fontSize: 16 }}>{ago(g.last_seen)}</span>} />
          </div>
          <Card title="Occurrences" hint="per minute, last 24 hours">
            <TimeChart series={[{ name: 'occurrences', points: g.spark, color: '--error' }]} format={(v) => count(v)} height={180} step={60} />
          </Card>
          <div className="grid g3" style={{ alignItems: 'start' }}>
            <Card title="Stack trace" className="span2">
              {g.stacktrace ? <CodeBlock>{g.stacktrace}</CodeBlock> : <span className="muted">No stack trace was attached to this error (send an <code>exception</code> span event to get one).</span>}
            </Card>
            <Card title="Sample traces" tight>
              <table className="table">
                <tbody>
                  {(g.sample_traces || []).map((t) => (
                    <tr key={t}><td className="first mono small"><Link to={`/traces/${t}`}>{t.slice(0, 20)}…</Link></td><td className="right last"><Link className="btn sm ghost" to={`/traces/${t}`}><Waypoints />Open</Link></td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
