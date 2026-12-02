import { Check, Copy, Database, ExternalLink, Play, Search, Table2, X, Zap } from '../components/icons.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, Empty, Loading, PageHeader, rowAction } from '../components/ui.jsx';
import { ago } from '../format.js';
import { useFilters } from '../lib/context.jsx';
import { useAsync, usePoll } from '../lib/hooks.js';
import { grafanaExplore } from './Embedded.jsx';
import QueryInput from '../components/QueryInput.jsx';
import { eventTerms } from '../lib/autocomplete.js';

import { LEVEL_COLOR, flatten, level } from '../lib/events.js';

function Histogram({ data, height = 110 }) {
  const ref = useRef(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const buckets = useMemo(() => {
    const m = new Map();
    for (const b of data?.buckets || []) {
      const row = m.get(b.t) || { t: b.t, error: 0, warning: 0, success: 0, info: 0 };
      row[b.level] += b.n;
      m.set(b.t, row);
    }
    return [...m.values()].sort((a, b) => a.t - b.t);
  }, [data]);
  const max = Math.max(1, ...buckets.map((b) => b.error + b.warning + b.success + b.info));
  const padL = 40;
  const bw = buckets.length ? (w - padL) / buckets.length : 0;
  const fmt = (t) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <div ref={ref}>
      <svg width={w} height={height} style={{ display: 'block' }}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={w} y1={(height - 26) * (1 - f) + 10} y2={(height - 26) * (1 - f) + 10} stroke="var(--border)" />
            <text x={padL - 6} y={(height - 26) * (1 - f) + 14} textAnchor="end" fontSize="11" fill="var(--text-3)">{Math.round(max * f)}</text>
          </g>
        ))}
        {buckets.map((b, i) => {
          let y = height - 16;
          return (
            <g key={b.t}>
              <title>{`${fmt(b.t)}, ${b.error} error, ${b.warning} warning, ${b.success} success, ${b.info} info`}</title>
              {['info', 'success', 'warning', 'error'].map((lv) => {
                const h = (b[lv] / max) * (height - 26);
                y -= h;
                return h > 0 && <rect key={lv} x={padL + i * bw + 1} y={y} width={Math.max(1, bw - 2)} height={h} fill={LEVEL_COLOR[lv]} opacity="0.85" />;
              })}
            </g>
          );
        })}
        {buckets.length > 0 && [0, Math.floor(buckets.length / 2), buckets.length - 1].map((i) => (
          <text key={i} x={padL + i * bw + bw / 2} y={height - 2} textAnchor="middle" fontSize="11" fill="var(--text-3)">{fmt(buckets[i].t)}</text>
        ))}
      </svg>
    </div>
  );
}

function Facet({ title, name, values, selected, onPick, dot }) {
  if (!values?.length) return null;
  return (
    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
      <div className="row-between" style={{ marginBottom: 6 }}>
        <span className="strong small" style={{ textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-2)' }}>{title}</span>
        {selected && <button type="button" className="btn ghost sm" style={{ height: 22, padding: '0 6px' }} onClick={() => onPick(name, '')}><X size={12} />clear</button>}
      </div>
      {values.map((v) => {
        // Events without the field are listed but cannot be selected ('' means "no filter").
        const empty = v.value === '';
        const on = !empty && selected === v.value;
        const label = empty ? '(not set)' : v.value;
        return (
          <button key={label} type="button" disabled={empty} title={empty ? 'Events without this field' : undefined} onClick={() => onPick(name, on ? '' : v.value)}
            style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, height: 26, padding: '0 6px', border: 0, borderRadius: 4, cursor: 'pointer', background: on ? 'var(--brand-soft)' : 'transparent', color: empty ? 'var(--text-3)' : 'var(--text)', font: '13px var(--font)' }}>
            <span style={{ width: 14, height: 14, borderRadius: 3, border: '1px solid var(--border-strong)', display: 'grid', placeItems: 'center', background: on ? 'var(--brand)' : 'transparent', flex: 'none' }}>
              {on && <Check size={10} color="#fff" />}
            </span>
            {dot && <span className="dot" style={{ background: LEVEL_COLOR[level(v.value)] }} />}
            <span className="ellipsis grow" style={{ textAlign: 'left' }}>{label}</span>
            <span className="subtle num small">{v.n.toLocaleString()}</span>
          </button>
        );
      })}
    </div>
  );
}

function EventPanel({ ev, onClose }) {
  const body = useMemo(() => {
    try {
      return JSON.parse(ev.body);
    } catch {
      return {};
    }
  }, [ev]);
  const attrs = flatten(body);
  const lv = level(ev.status);
  return (
    <aside className="card" style={{ position: 'sticky', top: 0, alignSelf: 'start', maxHeight: 'calc(100vh - 140px)', overflow: 'auto' }}>
      <header className="card-header">
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}><span className="dot" style={{ background: LEVEL_COLOR[lv] }} /><span className="strong ellipsis">{ev.title}</span></div>
          <div className="subtle small" style={{ marginTop: 2 }}>{new Date(ev.ts).toLocaleString()}</div>
        </div>
        <button type="button" className="btn ghost icon" onClick={onClose} title="Close"><X /></button>
      </header>
      <div className="card-body stack">
        <dl className="kv small">
          <dt>Type</dt><dd className="mono">{ev.event_type}</dd>
          <dt>Status</dt><dd><span className="badge" style={{ background: 'transparent', border: `1px solid ${LEVEL_COLOR[lv]}`, color: LEVEL_COLOR[lv] }}>{lv}</span></dd>
          <dt>Source</dt><dd>{ev.source || '—'}</dd>
          <dt>Environment</dt><dd><span className="tag">{ev.environment}</span></dd>
        </dl>
        <div>
          <h3 style={{ marginBottom: 8 }}>Attributes</h3>
          <table className="table" style={{ fontSize: 12 }}>
            <tbody>
              {attrs.map(([k, v]) => (
                <tr key={k}><td className="muted" style={{ height: 30, paddingLeft: 0 }}>{k}</td><td className="mono" style={{ height: 30, whiteSpace: 'normal', wordBreak: 'break-all' }}>{v}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 style={{ marginBottom: 8 }}>JSON</h3>
          <CodeBlock>{JSON.stringify(body, null, 2)}</CodeBlock>
        </div>
      </div>
    </aside>
  );
}

function Explorer() {
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [selected, setSelected] = useState(null);
  const f = { type: params.get('type') || '', status: params.get('status') || '', source: params.get('source') || '' };
  const query = { range, env, q: params.get('q') || '', ...f };
  const deps = [range, env, query.q, f.type, f.status, f.source];
  const list = usePoll(() => api.eventsSearch({ ...query, limit: 200 }), 15000, deps);
  // Suggestions come from what the account sends in this range, whatever the
  // search typed so far: facet values plus the words of a sample of events.
  const sample = usePoll(() => Promise.all([api.eventsSearch({ range, env, limit: 300 }), api.eventsFacets({ range, env })]), 120000, [range, env]);
  const terms = useMemo(() => eventTerms(sample.data?.[0] || [], sample.data?.[1] || {}), [sample.data]);
  const suggestTerms = useCallback(() => terms, [terms]);
  const facets = usePoll(() => api.eventsFacets(query), 15000, deps);
  const hist = usePoll(() => api.eventsHistogram(query), 15000, deps);
  const set = useCallback((k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  }, [params, setParams]);
  const rows = list.data || [];
  const fac = facets.data || {};

  return (
    <div className="stack">
      <form onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }} className="row" style={{ gap: 8 }}>
        <div className="grow ev-search">
          <QueryInput lang="text" mono={false} label="Search events" value={q} onChange={setQ} onRun={(v) => set('q', v)} suggest={suggestTerms}
            placeholder="Search events: text in the title or any attribute (e.g. A-12345, payments, BR)" />
        </div>
        <button type="submit" className="btn" style={{ height: 36 }}>Search</button>
      </form>
      <Card tight title={`${(fac.total ?? 0).toLocaleString()} events`} hint="by status"
        actions={<div className="row small" style={{ gap: 12 }}>{Object.entries(LEVEL_COLOR).map(([k, c]) => <span key={k} className="row" style={{ gap: 5 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: c }} />{k}</span>)}</div>}>
        <div style={{ padding: '12px 16px' }}>{hist.loading && !hist.data ? <div className="skeleton" style={{ height: 110 }} /> : <Histogram data={hist.data} />}</div>
      </Card>
      <div className="stack-phone" style={{ display: 'grid', gridTemplateColumns: selected ? '240px minmax(0, 1fr) 380px' : '240px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        <div className="card" style={{ overflow: 'hidden' }}>
          <Facet title="Status" name="status" values={fac.status} selected={f.status} onPick={set} dot />
          <Facet title="Event type" name="type" values={fac.type} selected={f.type} onPick={set} />
          <Facet title="Source" name="source" values={fac.source} selected={f.source} onPick={set} />
          <Facet title="Environment" name="env" values={fac.env} selected={env} onPick={set} />
        </div>
        <Card tight>
          {list.loading && !list.data ? <Loading rows={8} /> : list.error ? <div style={{ padding: 16 }}><Banner kind="error">{list.error.message}</Banner></div> : rows.length === 0 ? (
            <Empty icon={Zap} title="No events match">Widen the time range or clear filters. Events arrive at <code>/v1/events</code> as JSON.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first" style={{ width: 150 }}>Date</th><th>Title</th><th>Type</th><th>Source</th><th className="last">Env</th></tr></thead>
                <tbody>
                  {rows.map((ev, i) => {
                    const lv = level(ev.status);
                    const on = selected && selected.ts === ev.ts && selected.title === ev.title && selected.body === ev.body;
                    return (
                      <tr key={i} {...rowAction(() => setSelected(ev))} style={on ? { background: 'var(--brand-soft)' } : undefined}>
                        <td className="first num muted" title={new Date(ev.ts).toLocaleString()}>
                          <span className="row" style={{ gap: 8 }}><span style={{ width: 3, height: 18, borderRadius: 2, background: LEVEL_COLOR[lv] }} />{new Date(ev.ts).toLocaleTimeString(undefined, { hour12: false })}</span>
                        </td>
                        <td className="ellipsis" style={{ maxWidth: 420 }}>{ev.title}</td>
                        <td><span className="tag">{ev.event_type}</span></td>
                        <td className="muted">{ev.source || '—'}</td>
                        <td className="last"><span className="tag">{ev.environment}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {selected && <EventPanel ev={selected} onClose={() => setSelected(null)} />}
      </div>
      <p className="subtle small">Showing the latest {rows.length} events, refreshes every 15 seconds, {list.data && rows[0] ? `newest ${ago(new Date(rows[0].ts).toISOString())}` : ''}</p>
    </div>
  );
}

const EXAMPLES = [
  ['Events per type (last hour)', `SELECT event_type, count() AS events
FROM oop.events
WHERE timestamp > now() - INTERVAL 1 HOUR
GROUP BY event_type
ORDER BY events DESC`],
  ['Revenue by country', `SELECT body.country::String AS country,
       count() AS orders,
       round(sum(body.amount::Float64), 2) AS revenue
FROM oop.events
WHERE event_type = 'checkout.completed'
GROUP BY country
ORDER BY revenue DESC`],
  ['Failed payments per minute', `SELECT toStartOfMinute(timestamp) AS minute, count() AS failed
FROM oop.events
WHERE event_type = 'payment.failed'
GROUP BY minute
ORDER BY minute DESC
LIMIT 30`],
  ['Latest raw events', `SELECT timestamp, environment, event_type, body
FROM oop.events
ORDER BY timestamp DESC
LIMIT 50`],
  ['Table schema', 'DESCRIBE TABLE oop.events'],
];

function SqlConsole() {
  const [sql, setSql] = useState(() => {
    try {
      return localStorage.getItem('oop-events-sql') || EXAMPLES[0][1];
    } catch {
      return EXAMPLES[0][1];
    }
  });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      localStorage.setItem('oop-events-sql', sql);
    } catch {
      /* storage unavailable */
    }
    try {
      setRes(await api.eventsSql(sql));
    } catch (e) {
      setErr(e);
      setRes(null);
    } finally {
      setBusy(false);
    }
  }, [sql]);
  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const cell = (v) => (v === null || v === undefined ? <span className="subtle">NULL</span> : typeof v === 'object' ? JSON.stringify(v) : String(v));

  return (
    <div className="stack">
      <Card tight title="Query" hint="ClickHouse SQL, read-only, 9 s timeout, up to 1,000 rows"
        actions={<>
          <select className="input" style={{ width: 240 }} value="" onChange={(e) => e.target.value && setSql(EXAMPLES[Number(e.target.value)][1])}>
            <option value="">Examples…</option>
            {EXAMPLES.map(([label], i) => <option key={label} value={i}>{label}</option>)}
          </select>
          <button type="button" className="btn primary" onClick={run} disabled={busy}>{busy ? <span className="spinner" /> : <Play />}Run</button>
        </>}>
        <textarea value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } }}
          style={{ width: '100%', minHeight: 170, resize: 'vertical', border: 0, outline: 'none', padding: 16, background: 'var(--surface-2)', color: 'var(--text)', font: '13px/1.6 var(--mono)', display: 'block' }} />
        <div className="row-between subtle small" style={{ padding: '8px 16px', borderTop: '1px solid var(--border)' }}>
          <span>Ctrl/⌘ + Enter to run, table <code>oop.events</code> (timestamp, environment, event_type, body JSON)</span>
          {res && <span className="num">{res.row_count.toLocaleString()} rows{res.truncated ? ' (first ones only)' : ''}, {res.elapsed_ms} ms, {res.rows_read?.toLocaleString()} rows read</span>}
        </div>
      </Card>
      {err && <Banner kind="error"><span className="mono small" style={{ whiteSpace: 'pre-wrap' }}>{err.message}</span></Banner>}
      {res && (
        <Card tight title="Results" actions={<button type="button" className="btn sm" onClick={() => navigator.clipboard?.writeText(JSON.stringify(res.rows, null, 2))}><Copy />Copy JSON</button>}>
          {res.rows.length === 0 ? <Empty icon={Table2} title="No rows" /> : (
            <div className="table-wrap" style={{ maxHeight: 520 }}>
              <table className="table">
                <thead><tr>{res.columns.map((c, i) => <th key={c.name} className={i === 0 ? 'first' : ''} title={c.type}>{c.name} <span className="subtle" style={{ fontWeight: 400 }}>{c.type}</span></th>)}</tr></thead>
                <tbody>
                  {res.rows.map((r, i) => (
                    <tr key={i}>{res.columns.map((c, j) => <td key={c.name} className={`mono ${j === 0 ? 'first' : ''}`} style={{ maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 12 }}>{cell(r[c.name])}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

export default function EventsPage() {
  const [params, setParams] = useSearchParams();
  const { range } = useFilters();
  const tab = params.get('tab') || 'explorer';
  const { data: health } = useAsync(() => api.health(), []);
  const ch = health?.components?.find((c) => c.component === 'events');
  const setTab = (t) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };
  return (
    <Page crumbs={[['Events'], [tab === 'sql' ? 'SQL' : 'Event explorer']]}
      actions={<>{tab === 'explorer' && <><EnvPicker /><TimePicker /></>}<a className="btn" href={`${grafanaExplore('events', '', range)}`} target="_blank" rel="noreferrer"><ExternalLink />Open in Grafana</a></>}>
      <PageHeader title="Events" subtitle="Business and deployment events sent as JSON to /v1/events, stored in your own ClickHouse." />
      {health && ch?.status !== 'ok' && <Banner kind="info">Your events database is starting. This page refreshes automatically.</Banner>}
      <nav className="tabs">
        <button type="button" className={tab === 'explorer' ? 'on' : ''} onClick={() => setTab('explorer')}><Zap />Explorer</button>
        <button type="button" className={tab === 'sql' ? 'on' : ''} onClick={() => setTab('sql')}><Database />SQL</button>
      </nav>
      {tab === 'explorer' ? <Explorer /> : <SqlConsole />}
    </Page>
  );
}
