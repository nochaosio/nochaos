import { ChartLine, ChevronDown, ChevronRight, Copy, ExternalLink, ListTree, ScrollText, TriangleAlert, Waypoints, X } from '../components/icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import CorrelatedLogs from '../components/CorrelatedLogs.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { ms, pct, rate } from '../format.js';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, ErrorText, Kpi, Loading, ModuleLink, PageHeader, useModuleOn } from '../components/ui.jsx';
import { useAsync } from '../lib/hooks.js';
import { loadPendingTrace } from '../lib/tracepending.js';
import { serviceColor, us, useServiceColorLegend } from './Traces.jsx';

const val = (t) => (typeof t.value === 'object' ? JSON.stringify(t.value) : String(t.value));
const isError = (sp) => sp.tags.some((t) => (t.key === 'error' && val(t) === 'true') || (t.key === 'otel.status_code' && val(t) === 'ERROR'));
const tag = (sp, k) => {
  const t = sp.tags.find((x) => x.key === k);
  return t ? val(t) : '';
};

/** Builds the span tree (parent -> children) in start-time order, with depth. */
function buildTree(trace) {
  const byId = new Map(trace.spans.map((s) => [s.spanID, { ...s, children: [] }]));
  const roots = [];
  for (const s of byId.values()) {
    const parent = s.references?.find((r) => r.refType === 'CHILD_OF' && byId.has(r.spanID));
    if (parent) byId.get(parent.spanID).children.push(s);
    else roots.push(s);
  }
  const sort = (list) => list.sort((a, b) => a.startTime - b.startTime).forEach((n) => sort(n.children));
  sort(roots);
  return roots;
}

function flatten(nodes, collapsed, depth = 0, out = []) {
  for (const n of nodes) {
    out.push({ node: n, depth });
    if (!collapsed.has(n.spanID)) flatten(n.children, collapsed, depth + 1, out);
  }
  return out;
}

function SpanPanel({ span, trace, t0, onClose, logCount, onLogs }) {
  const proc = trace.processes[span.processID] || {};
  const rows = [...span.tags].sort((a, b) => a.key.localeCompare(b.key));
  return (
    <aside className="card" style={{ position: 'sticky', top: 0, alignSelf: 'start', maxHeight: 'calc(100vh - 140px)', overflow: 'auto' }}>
      <header className="card-header">
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: serviceColor(proc.serviceName) }} />
            <span className="strong">{proc.serviceName}</span>
            {isError(span) && <span className="badge error">error</span>}
          </div>
          <div className="mono small muted ellipsis" style={{ marginTop: 2 }}>{span.operationName}</div>
        </div>
        <button type="button" className="btn ghost icon" onClick={onClose} title="Close"><X /></button>
      </header>
      <div className="card-body stack">
        <dl className="kv small">
          <dt>Duration</dt><dd>{us(span.duration)}</dd>
          <dt>Start offset</dt><dd>{us(span.startTime - t0)}</dd>
          <dt>Span ID</dt><dd className="mono">{span.spanID}</dd>
          <dt>Kind</dt><dd>{tag(span, 'span.kind') || '—'}</dd>
          {tag(span, 'otel.status_description') && <><dt>Status</dt><dd style={{ color: 'var(--error)' }}>{tag(span, 'otel.status_description')}</dd></>}
        </dl>
        {logCount > 0 && <button type="button" className="btn sm" onClick={onLogs}><ScrollText />{logCount} log line{logCount > 1 ? 's' : ''} from this span</button>}
        <div>
          <h3 style={{ marginBottom: 8 }}>Attributes</h3>
          <table className="table" style={{ fontSize: 12 }}>
            <tbody>
              {rows.map((t) => (
                <tr key={t.key}><td className="muted" style={{ height: 30, paddingLeft: 0 }}>{t.key}</td><td className="mono" style={{ height: 30, whiteSpace: 'normal', wordBreak: 'break-all' }}>{val(t)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {proc.tags?.length > 0 && (
          <div>
            <h3 style={{ marginBottom: 8 }}>Resource</h3>
            <table className="table" style={{ fontSize: 12 }}>
              <tbody>
                {proc.tags.map((t) => (
                  <tr key={t.key}><td className="muted" style={{ height: 30, paddingLeft: 0 }}>{t.key}</td><td className="mono" style={{ height: 30 }}>{val(t)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {span.logs?.length > 0 && (
          <div>
            <h3 style={{ marginBottom: 8 }}>Events</h3>
            {span.logs.map((l, i) => (
              <div key={i} className="small" style={{ padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                <span className="subtle num">+{us(l.timestamp - t0)}</span>{' '}
                {l.fields.map((f) => `${f.key}=${val(f)}`).join(' ')}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

export default function TraceDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  // start_us comes from the search row: a trace listed seconds ago may not
  // be stored yet (#66); the API then answers pending and this page retries
  // for up to 40 s instead of blaming retention.
  const startUs = params.get('start_us') || '';
  const [pending, setPending] = useState(false);
  const cancelPrevious = useRef(null);
  useEffect(() => () => cancelPrevious.current?.(), []);
  const { data, error, loading } = useAsync(() => {
    let current = true;
    const done = loadPendingTrace(() => api.trace(id, startUs), { onPending: (p) => current && setPending(p), isCancelled: () => !current });
    // useAsync ignores stale answers; this stops the stale retry loop too.
    cancelPrevious.current?.();
    cancelPrevious.current = () => { current = false; };
    return done;
  }, [id, startUs]);
  // The trace's logs and metrics read the logs and metrics modules: their
  // tabs (and calls) exist only while those are on.
  const logsOn = useModuleOn('logs');
  const metricsOn = useModuleOn('metrics');
  const asked = params.get('view') || 'waterfall';
  const view = (asked === 'logs' && !logsOn) || (asked === 'metrics' && !metricsOn) ? 'waterfall' : asked;
  const setView = (v) => {
    const next = new URLSearchParams(params);
    if (v === 'waterfall') next.delete('view');
    else next.set('view', v);
    setParams(next, { replace: true });
  };
  const logs = useAsync(() => (logsOn ? api.traceLogs(id).catch((e) => ({ error: e, logs: [] })) : Promise.resolve({ enabled: false, logs: [] })), [id, logsOn]);
  const [spanFilter, setSpanFilter] = useState('');
  const [collapsed, setCollapsed] = useState(new Set());
  const [selected, setSelected] = useState(null);
  const trace = data?.trace;
  const sum = data?.summary;
  const legend = useServiceColorLegend(trace);
  const tree = useMemo(() => (trace ? buildTree(trace) : []), [trace]);
  const rows = useMemo(() => flatten(tree, collapsed), [tree, collapsed]);
  const t0 = sum?.start_us || 0;
  const total = Math.max(1, sum?.duration_us || 1);
  const toggle = (sid) => {
    const next = new Set(collapsed);
    if (next.has(sid)) next.delete(sid);
    else next.add(sid);
    setCollapsed(next);
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const spanById = useMemo(() => new Map((trace?.spans || []).map((sp) => [sp.spanID.toLowerCase(), sp])), [trace]);
  const spanName = (sid) => {
    const sp = spanById.get(sid);
    return sp ? `${trace.processes[sp.processID]?.serviceName}: ${sp.operationName}` : '';
  };
  const logRows = logs.data?.logs || [];
  const shownLogs = spanFilter ? logRows.filter((l) => l.span_id === spanFilter) : logRows;
  const pickSpan = (sid) => {
    const sp = spanById.get(sid);
    if (sp) {
      setSelected(sp);
      setView('waterfall');
    }
  };

  return (
    <Page crumbs={[['APM'], ['Traces', '/traces'], [id.slice(0, 16)]]}
      actions={<>
        <ModuleLink className="btn" to={`/logs?q=${encodeURIComponent(`trace_id:="${id}"`)}${sum ? `&range=${rangeFor(sum.start_us)}` : ''}`}><ScrollText />Log explorer</ModuleLink>
        <a className="btn" href={`/jaeger/trace/${id}`} target="_blank" rel="noreferrer"><ExternalLink />Jaeger UI</a>
      </>}>
      <ErrorText error={error} />
      {pending && !data && (
        <div className="card" role="status" style={{ padding: 16, marginBottom: 16 }}>
          <div className="strong">Still being stored</div>
          <div className="muted small">This trace was received seconds ago and is not fully stored yet. The page retries on its own for up to 40 seconds.</div>
        </div>
      )}
      {loading && !data ? <Loading rows={10} /> : trace && (
        <>
          <PageHeader
            title={<span className="row" style={{ gap: 10 }}><span>{sum.service}</span><span className="mono muted" style={{ fontWeight: 500, fontSize: 16 }}>{sum.operation}</span></span>}
            badge={sum.errors ? <span className="badge error"><TriangleAlert size={11} />{sum.errors} error{sum.errors > 1 ? 's' : ''}</span> : <span className="badge ok">OK</span>}
            meta={<span className="row" style={{ gap: 8 }}>Trace <span className="mono">{id}</span><button type="button" className="btn ghost sm" onClick={() => navigator.clipboard?.writeText(id)}><Copy />Copy</button></span>}
          />
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <Kpi label="Duration" value={us(sum.duration_us)} />
            <Kpi label="Spans" value={sum.spans} />
            <Kpi label="Services" value={Object.keys(sum.services).length} />
            <Kpi label="Started" value={new Date(sum.start_us / 1000).toLocaleTimeString(undefined, { hour12: false })} />
          </div>
          <nav className="tabs" style={{ marginBottom: 16 }}>
            <button type="button" className={view === 'waterfall' ? 'on' : ''} onClick={() => setView('waterfall')}><ListTree />Waterfall</button>
            {logsOn && <button type="button" className={view === 'logs' ? 'on' : ''} onClick={() => setView('logs')}><ScrollText />Logs{logs.data?.enabled !== false && <span className="subtle num" style={{ marginLeft: 6 }}>{logs.loading && !logs.data ? '…' : logRows.length}</span>}</button>}
            {metricsOn && <button type="button" className={view === 'metrics' ? 'on' : ''} onClick={() => setView('metrics')}><ChartLine />Metrics</button>}
          </nav>
          {view === 'logs' && (
            <Card tight title={spanFilter ? `Logs of span ${spanName(spanFilter) || spanFilter}` : 'Logs of this trace'}
              hint={logs.data?.truncated ? 'first 500 lines' : 'matched by trace id, oldest first'}
              actions={spanFilter && <button type="button" className="btn sm ghost" onClick={() => setSpanFilter('')}><X />All spans</button>}>
              <ErrorText error={logs.data?.error} />
              {logs.loading && !logs.data ? <Loading rows={5} /> : logs.data?.enabled === false ? (
                <div className="muted small" style={{ padding: 24 }}>Logs are not turned on for this account.</div>
              ) : (
                <CorrelatedLogs rows={shownLogs} onSpan={pickSpan} spanName={spanName}
                  empty={<>No log line carries this trace id. Logs link to traces when the application writes the trace id on each record: OpenTelemetry SDK log bridges do it, or a <span className="mono">trace_id</span> attribute.</>} />
              )}
            </Card>
          )}
          {view === 'metrics' && <TraceMetrics id={id} />}
          {view === 'waterfall' && <div className="stack-phone" style={{ display: 'grid', gridTemplateColumns: selected ? 'minmax(0, 1fr) 380px' : 'minmax(0, 1fr)', gap: 16 }}>
            <Card tight title="Waterfall" actions={<div className="row small" style={{ gap: 12, flexWrap: 'wrap' }}>{legend.map(([s, n]) => <span key={s} className="row" style={{ gap: 5 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: serviceColor(s) }} />{s} <span className="subtle">{n}</span></span>)}</div>}>
              <div style={{ display: 'grid', gridTemplateColumns: '38% 62%', fontSize: 12 }}>
                <div style={{ height: 30, borderBottom: '1px solid var(--border)', background: 'var(--surface-2)', padding: '0 16px', display: 'flex', alignItems: 'center', color: 'var(--text-2)', fontWeight: 500 }}>Service / operation</div>
                <div style={{ height: 30, borderBottom: '1px solid var(--border)', background: 'var(--surface-2)', position: 'relative', marginRight: 16 }}>
                  {ticks.map((f) => (
                    <span key={f} className="subtle num" style={{ position: 'absolute', left: `${f * 97}%`, top: 8, whiteSpace: 'nowrap', transform: f === 1 ? 'translateX(-100%)' : f === 0 ? 'none' : 'translateX(-50%)' }}>{us(Math.round(total * f))}</span>
                  ))}
                </div>
                {rows.map(({ node: sp, depth }) => {
                  const svc = trace.processes[sp.processID]?.serviceName;
                  const err = isError(sp);
                  const left = ((sp.startTime - t0) / total) * 100;
                  const width = Math.max(0.3, (sp.duration / total) * 100);
                  const on = selected?.spanID === sp.spanID;
                  const bg = on ? 'var(--brand-soft)' : undefined;
                  return [
                    <div key={sp.spanID + 'l'} onClick={() => setSelected(sp)} style={{ height: 30, display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 12 + depth * 16, paddingRight: 8, borderBottom: '1px solid var(--border)', cursor: 'pointer', background: bg, minWidth: 0 }}>
                      {sp.children.length > 0 ? (
                        <button type="button" className="btn ghost icon" style={{ width: 18, height: 18 }} onClick={(e) => { e.stopPropagation(); toggle(sp.spanID); }}>
                          {collapsed.has(sp.spanID) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        </button>
                      ) : <span style={{ width: 18 }} />}
                      <span style={{ width: 3, height: 16, borderRadius: 2, background: serviceColor(svc), flex: 'none' }} />
                      <span style={{ fontWeight: 500, flex: 'none' }}>{svc}</span>
                      <span className="mono muted ellipsis">{sp.operationName}</span>
                      {err && <TriangleAlert size={13} color="var(--error)" style={{ flex: 'none' }} />}
                    </div>,
                    <div key={sp.spanID + 'r'} onClick={() => setSelected(sp)} style={{ height: 30, position: 'relative', borderBottom: '1px solid var(--border)', cursor: 'pointer', background: bg, marginRight: 0, paddingRight: 16 }}>
                      <div style={{ position: 'absolute', top: 9, height: 12, left: `calc(${left}% * 0.97)`, width: `calc(${width}% * 0.97)`, minWidth: 2, borderRadius: 2, background: serviceColor(svc), opacity: 0.85, outline: err ? '2px solid var(--error)' : 'none' }} />
                      {left + width > 80 ? (
                        <span className="num" style={{ position: 'absolute', top: 7, right: `calc(${100 - (left + width) * 0.97}% + 6px)`, color: 'var(--text)', fontWeight: 500, whiteSpace: 'nowrap', textShadow: '0 0 3px rgba(0,0,0,0.6)' }}>{us(sp.duration)}</span>
                      ) : (
                        <span className="num subtle" style={{ position: 'absolute', top: 7, left: `calc(${(left + width) * 0.97}% + 6px)`, whiteSpace: 'nowrap' }}>{us(sp.duration)}</span>
                      )}
                    </div>,
                  ];
                })}
              </div>
            </Card>
            {selected && <SpanPanel span={selected} trace={trace} t0={t0} onClose={() => setSelected(null)}
              logCount={logs.data?.by_span?.[selected.spanID.toLowerCase()] || 0}
              onLogs={logsOn ? () => { setSpanFilter(selected.spanID.toLowerCase()); setView('logs'); } : undefined} />}
          </div>}
        </>
      )}
    </Page>
  );
}

// rangeFor is the smallest global range that still holds a moment.
export function rangeFor(startUs) {
  const age = Date.now() - startUs / 1000;
  const h = 3600e3;
  for (const [id, d] of [['15m', h / 4], ['1h', h], ['6h', 6 * h], ['24h', 24 * h], ['3d', 72 * h], ['7d', 168 * h], ['15d', 360 * h]]) {
    if (age < d * 0.9) return id;
  }
  return '30d';
}

const BAND = { '<p50': ['ok', 'faster than half of the requests'], 'p50-p95': ['', 'slower than half, within p95'], 'p95-p99': ['warn', 'slower than 95% of the requests'], '>p99': ['error', 'slower than 99% of the requests'] };

// TraceMetrics: the RED numbers of every service of the trace at the moment
// it ran, and where the trace's own spans fall in their endpoint's latency.
function TraceMetrics({ id }) {
  const { data, error, loading } = useAsync(() => api.traceMetrics(id), [id]);
  if (loading && !data) return <Loading rows={6} />;
  if (error) return <ErrorText error={error} />;
  const marker = [{ t: data.start, label: 'this trace', color: '--brand' }];
  const around = (svc) => `/services/${encodeURIComponent(svc)}?tab=traces&start=${data.start - 300}&end=${data.end + 300}&range=${rangeFor(data.start * 1e6)}`;
  if (!data.services.length) {
    return <Card><div className="muted small">No server or consumer span in this trace: RED metrics are computed from them.</div></Card>;
  }
  return (
    <div className="stack">
      {data.services.map((s) => (
        <Card key={s.service} tight title={<Link to={`/services/${encodeURIComponent(s.service)}?range=${rangeFor(data.start * 1e6)}`}>{s.service}</Link>}
          hint={s.environment ? `environment ${s.environment}, 30 minutes on each side of the trace` : '30 minutes on each side of the trace'}
          actions={<Link className="btn sm ghost" to={around(s.service)}><Waypoints />Traces around this moment</Link>}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Endpoint</th><th className="right">This trace</th><th className="right">p50</th><th className="right">p95</th><th className="right">p99</th><th className="right">Requests</th><th className="right">Error rate</th><th className="last" /></tr></thead>
              <tbody>
                {s.operations.map((o) => {
                  const [kind, text] = BAND[o.percentile] || ['', 'no metrics for this endpoint at that time'];
                  return (
                    <tr key={o.endpoint} data-testid="trace-endpoint">
                      <td className="first mono">{o.endpoint}{o.error && <TriangleAlert size={12} color="var(--error)" style={{ marginLeft: 6 }} />}</td>
                      <td className="right num strong">{ms(o.span_ms)}</td>
                      <td className="right num">{ms(o.p50_ms)}</td>
                      <td className="right num">{ms(o.p95_ms)}</td>
                      <td className="right num">{ms(o.p99_ms)}</td>
                      <td className="right num">{rate(o.rps)} <span className="subtle">req/s</span></td>
                      <td className="right num">{pct(o.error_rate)}</td>
                      <td className="last">{kind ? <span className={`badge ${kind}`} title={text}>{o.percentile}</span> : <span className="subtle small" title={text}>{o.percentile || 'n/a'}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="grid g3" style={{ padding: 12 }}>
            <TimeChart step={data.step_seconds} series={[{ name: 'requests', points: s.series.rps?.points || [] }]} format={rate} height={140} markers={marker} legend={false} />
            <TimeChart step={data.step_seconds} series={[{ name: 'error rate', points: s.series.err?.points || [], color: '--error' }]} format={(v) => pct(v)} height={140} markers={marker} legend={false} />
            <TimeChart step={data.step_seconds} fill={false} series={[{ name: 'p95', points: s.series.p95?.points || [] }]} format={ms} height={140} markers={marker} legend={false} />
          </div>
        </Card>
      ))}
    </div>
  );
}
