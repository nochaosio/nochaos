import { ExternalLink, Search, Waypoints, X } from '../components/icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago } from '../format.js';
import { useAsync, useDebounced } from '../lib/hooks.js';
import { durationParam } from '../lib/traces.js';
import { useFilters } from '../lib/context.jsx';

const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];

/** Stable color per service name, shared by every trace view. */
export function serviceColor(name) {
  let h = 0;
  for (const c of name || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/** Formats a duration given in microseconds. */
export function us(v) {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)} s`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)} ms`;
  return `${v} µs`;
}

function Scatter({ rows, onPick, height = 160 }) {
  const ref = useRef(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const pad = { l: 56, r: 12, t: 8, b: 22 };
  if (rows.length === 0) return <div ref={ref} style={{ height }} />;
  const xs = rows.map((r) => r.start_us);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs) || x0 + 1;
  const ymax = Math.max(...rows.map((r) => r.duration_us)) * 1.1 || 1;
  const sx = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r);
  const sy = (y) => pad.t + (1 - y / ymax) * (height - pad.t - pad.b);
  const t = (v) => new Date(v / 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return (
    <div ref={ref}>
      <svg width={w} height={height} style={{ display: 'block' }}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={w - pad.r} y1={sy(ymax * f)} y2={sy(ymax * f)} stroke="var(--border)" />
            <text x={pad.l - 8} y={sy(ymax * f) + 4} textAnchor="end" fontSize="11" fill="var(--text-3)">{us(Math.round(ymax * f))}</text>
          </g>
        ))}
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={sx(x0 + f * (x1 - x0))} y={height - 6} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'} fontSize="11" fill="var(--text-3)">{t(x0 + f * (x1 - x0))}</text>
        ))}
        {rows.map((r) => (
          <circle key={r.trace_id} cx={sx(r.start_us)} cy={sy(r.duration_us)} r={Math.min(9, 3 + Math.sqrt(r.spans))}
            fill={r.errors ? 'var(--error)' : serviceColor(r.service)} fillOpacity="0.55" stroke={r.errors ? 'var(--error)' : serviceColor(r.service)}
            style={{ cursor: 'pointer' }} onClick={() => onPick(r)}>
            <title>{`${r.service}, ${r.operation}\n${us(r.duration_us)}, ${r.spans} spans${r.errors ? `, ${r.errors} errors` : ''}`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

/**
 * Native trace search. `fixedService` pins the service (service page tab);
 * otherwise the service comes from the picker / URL.
 */
export function TraceExplorer({ fixedService, initialOperation }) {
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const services = useAsync(() => api.traceServices(), []);
  const [service, setService] = useState(fixedService || params.get('service') || '');
  const [operation, setOperation] = useState(initialOperation || params.get('operation') || '');
  const [status, setStatus] = useState(params.get('errors') === 'true' ? 'errors' : 'all');
  // The field is free text: the search waits for a pause in the typing and
  // only takes a valid duration (a bare number is ms), so typing "300ms"
  // does not query 3, 30 and 300 on the way.
  const [minText, setMinText] = useState(params.get('minDuration') || '');
  const typed = durationParam(useDebounced(minText, 400));
  const [minDuration, setMinDuration] = useState(durationParam(minText) ?? '');
  useEffect(() => {
    if (typed !== null) setMinDuration(typed);
  }, [typed]);
  const [limit, setLimit] = useState('100');
  // start/end (unix seconds): a moment picked on a metrics chart or a trace.
  const start = params.get('start') || '';
  const end = params.get('end') || '';
  const clearWindow = () => {
    const next = new URLSearchParams(params);
    next.delete('start');
    next.delete('end');
    setParams(next, { replace: true });
  };
  const ops = useAsync(() => (service ? api.traceOperations(service) : Promise.resolve([])), [service]);

  useEffect(() => {
    if (!service && services.data?.length) setService(services.data.includes('frontend') ? 'frontend' : services.data[0]);
  }, [services.data, service]);

  const query = { service, operation, errors: status === 'errors' ? 'true' : '', minDuration, limit, range, env, start, end };
  const result = useAsync(() => (service ? api.traceSearch(query) : Promise.resolve([])), [service, operation, status, minDuration, limit, range, env, start, end]);

  useEffect(() => {
    if (fixedService) return;
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries({ service, operation, errors: status === 'errors' ? 'true' : '', minDuration })) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, operation, status, minDuration]);

  const rows = result.data || [];
  const maxDur = Math.max(1, ...rows.map((r) => r.duration_us));
  const errors = rows.filter((r) => r.errors).length;
  // start_us lets the detail page wait for a trace search listed before it
  // is fully stored (#66), instead of a retention message.
  const open = (r) => navigate(`/traces/${r.trace_id}?${new URLSearchParams({ ...(range !== '1h' ? { range } : {}), ...(r.start_us ? { start_us: String(r.start_us) } : {}) })}`);

  return (
    <div className="stack">
      <Card tight>
        <div className="row" style={{ padding: 12, gap: 10, flexWrap: 'wrap' }}>
          {!fixedService && (
            <label className="row" style={{ gap: 6 }}>
              <span className="muted small">Service</span>
              <select className="input" style={{ width: 180 }} value={service} onChange={(e) => { setService(e.target.value); setOperation(''); }}>
                {(services.data || []).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
          <label className="row" style={{ gap: 6 }}>
            <span className="muted small">Operation</span>
            <select className="input" style={{ width: 220 }} value={operation} onChange={(e) => setOperation(e.target.value)}>
              <option value="">All operations</option>
              {(ops.data || []).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <Segmented options={[['all', 'All traces'], ['errors', 'Errors only']]} value={status} onChange={setStatus} />
          <label className="row" style={{ gap: 6 }}>
            <span className="muted small">Min duration</span>
            <input className="input" style={{ width: 96, ...(typed === null && { borderColor: 'var(--error)' }) }} placeholder="e.g. 300ms"
              title="A duration such as 300ms, 1.5s or 1m; a plain number is milliseconds" value={minText} onChange={(e) => setMinText(e.target.value)} />
          </label>
          <label className="row" style={{ gap: 6 }}>
            <span className="muted small">Limit</span>
            <select className="input" style={{ width: 80 }} value={limit} onChange={(e) => setLimit(e.target.value)}>
              {['20', '100', '250', '500'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
          {start && end && (
            <span className="badge" data-testid="trace-window" title="Traces that started in this window">
              {new Date(start * 1000).toLocaleTimeString(undefined, { hour12: false })} to {new Date(end * 1000).toLocaleTimeString(undefined, { hour12: false })}
              <button type="button" className="btn ghost icon" style={{ width: 16, height: 16 }} onClick={clearWindow} title="Whole time range"><X size={11} /></button>
            </span>
          )}
          <div className="grow" />
          <button type="button" className="btn" onClick={result.reload}><Search />Search</button>
        </div>
      </Card>
      <ErrorText error={result.error} />
      <Card title="Duration over time" hint="each dot is a trace, red has errors, click to open">
        {result.loading && !result.data ? <div className="skeleton" style={{ height: 160 }} /> : <Scatter rows={rows} onPick={open} />}
      </Card>
      <Card tight title={`${rows.length} ${rows.length === 1 ? 'trace' : 'traces'}`} hint={errors ? `${errors} with errors` : 'no errors'}>
        {result.loading && !result.data ? <Loading rows={6} /> : rows.length === 0 ? (
          <Empty icon={Waypoints} title="No traces match these filters">Widen the time range or remove filters.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th className="first">Started</th><th>Root span</th><th style={{ width: '24%' }}>Duration</th><th className="right">Spans</th><th>Services</th><th className="right last">Status</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.trace_id} {...rowAction(() => open(r))}>
                    <td className="first muted" title={new Date(r.start_us / 1000).toLocaleString()}>{ago(new Date(r.start_us / 1000).toISOString())}</td>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <span style={{ width: 3, height: 18, borderRadius: 2, background: serviceColor(r.service), flex: 'none' }} />
                        <span className="strong" style={{ fontWeight: 500 }}>{r.service}</span>
                        <span className="mono muted ellipsis" style={{ maxWidth: 260 }}>{r.operation}</span>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <div className="grow" style={{ height: 6, background: 'var(--surface-3)', borderRadius: 3 }}>
                          <div style={{ width: `${Math.max(1, (r.duration_us / maxDur) * 100)}%`, height: '100%', borderRadius: 3, background: r.errors ? 'var(--error)' : 'var(--c1)' }} />
                        </div>
                        <span className="num" style={{ width: 70, textAlign: 'right' }}>{us(r.duration_us)}</span>
                      </div>
                    </td>
                    <td className="right num">{r.spans}</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {Object.entries(r.services).slice(0, 4).map(([s, n]) => (
                          <span key={s} className="tag" style={{ borderColor: 'transparent', background: 'var(--surface-3)', fontFamily: 'var(--font)' }}>
                            <i style={{ width: 6, height: 6, borderRadius: 2, background: serviceColor(s), marginRight: 5 }} />{s} {n}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="right last">
                      {r.errors ? <span className="badge error">{r.errors} error{r.errors > 1 ? 's' : ''}</span> : <span className="badge ok">OK</span>}
                      {r.status_code && <span className="subtle small num" style={{ marginLeft: 8 }}>{r.status_code}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function TracesPage() {
  const [params] = useSearchParams();
  return (
    <Page crumbs={[['APM'], ['Traces']]} actions={<><EnvPicker /><TimePicker /><a className="btn" href={`/jaeger/search${params.get('service') ? `?service=${encodeURIComponent(params.get('service'))}` : ''}`} target="_blank" rel="noreferrer"><ExternalLink />Open in Jaeger UI</a></>}>
      <PageHeader title="Traces" subtitle="Search distributed traces by service, operation, status and duration." />
      <TraceExplorer />
    </Page>
  );
}

export function useServiceColorLegend(trace) {
  return useMemo(() => {
    if (!trace) return [];
    const counts = {};
    for (const sp of trace.spans) {
      const s = trace.processes[sp.processID]?.serviceName || 'unknown';
      counts[s] = (counts[s] || 0) + 1;
    }
    return Object.entries(counts);
  }, [trace]);
}
