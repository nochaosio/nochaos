import { Bug, Flame, Play, RefreshCw, Search, X } from '../components/icons.jsx';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Loading, PageHeader, rowAction, useModuleOn } from '../components/ui.jsx';
import { ago, count, date } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { duration, filtersFromParams, fmtVital, initials, mergeFacets, rateVital, sessionTitle, sessionsQuery, toggleFacet } from '../lib/rum.js';

const FACETS = [['browser', 'Browser'], ['os', 'OS'], ['device_type', 'Device'], ['country', 'Country']];
const SORTS = [['started_at', 'Newest'], ['duration', 'Longest'], ['errors', 'Most errors'], ['events', 'Most events']];

/** A visitor avatar from the initials, stable color per title. */
export function Avatar({ s, size = 26 }) {
  const t = sessionTitle(s);
  let h = 0;
  for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 360;
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4, background: s?.anonymous ? 'var(--surface-3)' : `oklch(0.55 0.12 ${h})` }} aria-hidden="true">{initials(s)}</span>;
}

export default function Sessions() {
  const replayOn = useModuleOn('replay');
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const filters = filtersFromParams(params);
  const [q, setQ] = useState(filters.q || '');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const key = sessionsQuery(params, range, env);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    setParams(next, { replace: true });
  };

  useEffect(() => {
    let live = true;
    setLoading(true);
    api.sessions(key).then((r) => live && (setResult(r), setError(null))).catch((e) => live && setError(e)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [key]);
  useEffect(() => { setQ(filters.q || ''); }, [filters.q]);

  const loadMore = async () => {
    if (!result?.next_cursor) return;
    setMore(true);
    try {
      const r = await api.sessions(sessionsQuery(params, range, env, result.next_cursor));
      setResult((cur) => ({ ...r, sessions: [...cur.sessions, ...r.sessions] }));
    } catch (e) { setError(e); } finally { setMore(false); }
  };

  const active = Object.entries(filters).filter(([k]) => !['sort', 'order', 'q'].includes(k));
  const clear = () => setParams(new URLSearchParams([['range', range], ['env', env]].filter(([, v]) => v && v !== '1h')), { replace: true });

  return (
    <Page crumbs={[['Frontend'], ['Sessions']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={() => set({ _: '' }) || setParams(new URLSearchParams(params), { replace: true })}><RefreshCw /></button></>}>
      <PageHeader title="Sessions" subtitle="Every recorded visit: who, where, what went wrong. Open one to watch it." />
      <ErrorText error={error} />
      <div className="grid g4" style={{ alignItems: 'start' }}>
        <Card title="Filters" tight className="filters">
          <div className="stack-sm" style={{ padding: 12 }}>
            <form className="input-icon" onSubmit={(e) => { e.preventDefault(); set({ q }); }}>
              <Search /><input className="input" placeholder="user, url, attribute…" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q !== (filters.q || '') && set({ q })} />
            </form>
            <label className="row small"><input type="checkbox" checked={filters.has_errors === 'true'} onChange={(e) => set({ has_errors: e.target.checked ? 'true' : '' })} /><Bug size={14} /> With errors</label>
            <label className="row small"><input type="checkbox" checked={filters.has_rage_clicks === 'true'} onChange={(e) => set({ has_rage_clicks: e.target.checked ? 'true' : '' })} /><Flame size={14} /> With rage clicks</label>
            <select className="input" value={filters.status || ''} onChange={(e) => set({ status: e.target.value })}>
              <option value="">Any status</option><option value="active">Live now</option><option value="closed">Closed</option><option value="expired">Expired (idle)</option>
            </select>
            <select className="input" value={filters.sort || 'started_at'} onChange={(e) => set({ sort: e.target.value === 'started_at' ? '' : e.target.value })}>
              {SORTS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </select>
            {active.length > 0 && <button type="button" className="btn sm ghost" onClick={clear}><X />Clear {active.length} filter{active.length > 1 ? 's' : ''}</button>}
          </div>
          {FACETS.map(([key, label]) => {
            const selected = params.getAll(key);
            const values = mergeFacets(result?.facets?.[key], selected);
            if (values.length === 0) return null;
            return (
              <div key={key} className="facet">
                <div className="menu-label">{label}</div>
                {values.map((f) => (
                  <button key={f.value} type="button" className={`facet-row ${selected.includes(f.value) ? 'on' : ''}`} onClick={() => setParams(toggleFacet(params, key, f.value), { replace: true })}>
                    <span className="ellipsis" style={{ textTransform: key === 'device_type' ? 'capitalize' : 'none' }}>{f.value}</span><span className="num subtle">{count(f.count)}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </Card>
        <Card tight className="span3" title={result ? `${result.total_is_estimate ? '10 000+' : count(result.total)} ${result.total === 1 && !result.total_is_estimate ? 'session' : 'sessions'}` : 'Sessions'} hint={filters.url ? `on ${filters.url}` : 'newest first'}>
          {loading && !result ? <Loading rows={8} /> : (result?.sessions || []).length === 0 ? (
            <Empty icon={Play} title="No sessions match">Widen the time range or clear the filters. Sessions appear a few seconds after the SDK sends the first batch.</Empty>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th className="first">Visitor</th><th>When</th><th className="right">Duration</th><th>Pages</th><th>Client</th><th className="right">LCP</th><th className="right">Signals</th><th className="last" /></tr></thead>
                  <tbody>
                    {result.sessions.map((s) => (
                      <tr key={s.session_id} {...rowAction(() => navigate(link(`/sessions/${s.session_id}`)))}>
                        <td className="first"><span className="row"><Avatar s={s} /><span className="stack-sm" style={{ gap: 0, minWidth: 0 }}><span className="ellipsis strong" style={{ fontWeight: 500, maxWidth: 220 }}>{sessionTitle(s)}</span><span className="subtle small mono">{s.session_id.slice(0, 8)}{s.status === 'active' && <span className="badge ok" style={{ marginLeft: 6 }}><span className="dot ok live" />live</span>}</span></span></span></td>
                        <td className="muted" title={date(s.started_at)}>{ago(s.started_at)}</td>
                        <td className="right num">{duration(s.duration_ms)}</td>
                        <td><span className="mono small ellipsis" style={{ maxWidth: 240, display: 'inline-block', verticalAlign: 'middle' }} title={s.entry_url}>{(s.entry_url || '').replace(/^https?:\/\/[^/]+/, '') || '/'}</span>{s.page_count > 1 && <span className="tag" style={{ marginLeft: 6 }}>+{s.page_count - 1}</span>}</td>
                        <td className="muted small">{s.browser}, {s.os}<span className="subtle">, {s.device_type}{s.country ? `, ${s.country}` : ''}</span></td>
                        <td className="right num"><span className={`badge ${{ good: 'ok', 'needs-improvement': 'warn', poor: 'error' }[rateVital('LCP', s.vitals?.lcp_ms)]}`} style={{ opacity: s.vitals?.lcp_ms ? 1 : 0.4 }}>{fmtVital('LCP', s.vitals?.lcp_ms)}</span></td>
                        <td className="right"><span className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          {s.error_count > 0 && <span className="badge error"><Bug />{s.error_count}</span>}
                          {s.rage_click_count > 0 && <span className="badge warn"><Flame />{s.rage_click_count}</span>}
                          {s.dead_click_count > 0 && <span className="badge warn" title="dead clicks">{s.dead_click_count} dead</span>}
                          {s.has_gaps && <span className="tag" title="batches were lost">lossy</span>}
                        </span></td>
                        <td className="last right">{s.replay && replayOn ? <Play size={16} color="var(--brand)" /> : <span className="subtle small" title="no recording on this plan">signals only</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {result.next_cursor && <div style={{ padding: 12, textAlign: 'center' }}><button type="button" className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Load more'}</button></div>}
            </>
          )}
        </Card>
      </div>
    </Page>
  );
}
