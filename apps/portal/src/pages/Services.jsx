import { ArrowDown, ArrowUp, Box, ChevronsUpDown, RefreshCw, Search } from '../components/icons.jsx';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Sparkline } from '../components/TimeChart.jsx';
import { ApdexBadge, Card, Empty, ErrorText, healthOf, Loading, PageHeader, rowAction } from '../components/ui.jsx';
import { ms, pct, rate } from '../format.js';
import { useFilters } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import StaleNote from '../components/StaleNote.jsx';

const COLUMNS = [
  { key: 'service', label: 'Service', align: 'left' },
  { key: 'rps', label: 'Requests', align: 'right' },
  { key: 'error_rate', label: 'Error rate', align: 'right' },
  { key: 'p50_ms', label: 'p50', align: 'right' },
  { key: 'p95_ms', label: 'p95', align: 'right' },
  { key: 'p99_ms', label: 'p99', align: 'right' },
  { key: 'apdex', label: 'Apdex', align: 'right' },
];

export function SortHeader({ col, sort, setSort, className = '' }) {
  const on = sort[0] === col.key;
  const Icon = on ? (sort[1] < 0 ? ArrowDown : ArrowUp) : ChevronsUpDown;
  return (
    <th className={`sortable ${col.align === 'right' ? 'right' : ''} ${className}`} onClick={() => setSort([col.key, on ? -sort[1] : col.align === 'right' ? -1 : 1])}>
      {col.label}
      <span className="sort" style={{ color: on ? 'var(--text)' : 'var(--text-3)' }}><Icon /></span>
    </th>
  );
}

/** Link to a service page keeping the time range and the row's environment. */
export function serviceLink(r, range, env) {
  const q = new URLSearchParams();
  if (range && range !== '1h') q.set('range', range);
  const e = env || r.environment;
  if (e) q.set('env', e);
  const qs = q.toString();
  return `/services/${encodeURIComponent(r.service)}${qs ? `?${qs}` : ''}`;
}

export function ErrorRate({ value }) {
  const color = value >= 0.05 ? 'var(--error)' : value >= 0.01 ? 'var(--warn)' : 'var(--ok)';
  return (
    <div className="bar-cell">
      <span className="num" style={{ color: value >= 0.01 ? color : undefined }}>{pct(value)}</span>
      <span className="minibar"><i style={{ width: `${Math.min(100, value * 1000)}%`, background: color }} /></span>
    </div>
  );
}

const PAGE = 100;

export default function Services() {
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(['rps', -1]);
  // Quick filter by health (?health=ok|warn|error), from the counters in the title.
  const [params, setParams] = useSearchParams();
  const health = ['ok', 'warn', 'error'].includes(params.get('health')) ? params.get('health') : '';
  const setHealth = (h) => { const n = new URLSearchParams(params); if (h && h !== health) n.set('health', h); else n.delete('health'); setParams(n, { replace: true }); setShown(PAGE); };
  // A thousand rows take a second to draw: show them a page at a time.
  const [shown, setShown] = useState(PAGE);
  const svcRes = usePoll(() => api.redServices(range, env), 30000, [range, env], { keep: true });
  const { data, error, loading, reload } = svcRes;
  const all = data?.services || [];
  const envs = [...new Set(all.map((s) => s.environment).filter(Boolean))];

  const rows = useMemo(() => {
    const list = all.filter((r) => r.service.toLowerCase().includes(q.toLowerCase()) && (!health || healthOf(r) === health));
    const [k, dir] = sort;
    return [...list].sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * dir);
  }, [all, q, sort, health]);
  const counts = { ok: 0, warn: 0, error: 0 };
  for (const r of all) counts[healthOf(r)]++;

  return (
    <Page crumbs={[['APM'], ['Services']]} actions={<><EnvPicker envs={envs} /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Services" subtitle={<><p>RED metrics from server and consumer spans, grouped by service.name and environment.</p><p>Error rate follows OpenTelemetry semantics: server spans with HTTP 5xx have status ERROR, 4xx do not. Apdex uses T = 500 ms.</p></>} />
      <ErrorText error={error} />
      <StaleNote res={svcRes} />
      <Card tight
        title={<span className="row" style={{ gap: 14 }}>
          <span>{all.length} services</span>
          <span className="row small muted" style={{ gap: 12, fontWeight: 400 }}>
            {[['ok', 'healthy'], ['warn', 'degraded'], ['error', 'critical']].map(([h, label]) => (
              <button key={h} type="button" className={`health-chip ${health === h ? 'on' : ''}`} aria-pressed={health === h} onClick={() => setHealth(h)}
                title={health === h ? 'Show every service' : `Show only ${label} services`}>
                <span className={`dot ${h}`} />{counts[h]} {label}
              </button>
            ))}
            {health && <button type="button" className="btn ghost sm" onClick={() => setHealth('')}>Clear</button>}
          </span>
        </span>}
        actions={<div className="input-icon" style={{ width: 260 }}><Search /><input className="input" placeholder="Filter services" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
        {loading && !data ? <Loading rows={6} /> : rows.length === 0 ? (
          <Empty icon={Box} title={q || health ? 'No service matches the filter' : 'No services reporting yet'} action={!q && <Link className="btn primary" to="/setup">Instrument a service</Link>}>
            {!q && <>Services appear here once they send traces with <code>OTEL_SERVICE_NAME</code> set.</>}
          </Empty>
        ) : (
          <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <SortHeader col={COLUMNS[0]} sort={sort} setSort={setSort} className="first" />
                  <th>Environment</th>
                  <th style={{ width: 120 }}>Throughput</th>
                  {COLUMNS.slice(1).map((c, i) => <SortHeader key={c.key} col={c} sort={sort} setSort={setSort} className={i === COLUMNS.length - 2 ? 'last' : ''} />)}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((r) => (
                  <tr key={r.service + r.environment} {...rowAction(() => navigate(serviceLink(r, range, env)))}>
                    <td className="first">
                      <div className="svc"><span className={`dot ${healthOf(r)}`} /><span className="ellipsis" style={{ maxWidth: 280 }}>{r.service}</span></div>
                    </td>
                    <td>{r.environment ? <span className="tag">{r.environment}</span> : <span className="subtle">—</span>}</td>
                    <td><Sparkline points={r.spark} width={100} height={22} /></td>
                    <td className="right num">{rate(r.rps)} <span className="subtle">req/s</span></td>
                    <td className="right"><ErrorRate value={r.error_rate} /></td>
                    <td className="right num">{ms(r.p50_ms)}</td>
                    <td className="right num">{ms(r.p95_ms)}</td>
                    <td className="right num">{ms(r.p99_ms)}</td>
                    <td className="right last"><ApdexBadge value={r.apdex} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <div className="row-between list-more">
              <span className="subtle small">Showing {shown} of {rows.length}, busiest first by the sort</span>
              <span className="row"><button type="button" className="btn sm" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>
                <button type="button" className="btn sm ghost" onClick={() => setShown(rows.length)}>Show all</button></span>
            </div>
          )}
          </>
        )}
      </Card>
    </Page>
  );
}
