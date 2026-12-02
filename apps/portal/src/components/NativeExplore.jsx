// Native explorers: the log explorer, the metrics explorer and the
// dashboards drawn by the portal itself. Phones always get them (Grafana's
// UI does not fit a phone); on larger screens they sit next to the embedded
// Grafana and the person picks one (useExplorerUi). They do what Grafana
// Explore does with the same query languages: the query in the URL (?q=),
// the page's environment and time range, level chips, filter for / filter
// out a field value, field stats, live tail, query history, several metric
// queries, a metrics browser, graph or table, and dashboards keep their
// variables, panels, queries and grid (read from Grafana's JSON). Logic in
// lib/explore.js.
import { missingGroupLabels } from '../lib/promgroup.js';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import QueryInput from './QueryInput.jsx';
import { LOGS_KEYWORDS, PROM_FUNCTIONS, PROM_KEYWORDS, RANGE_WINDOWS } from '../lib/autocomplete.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import {
  addFieldFilter, buildSelector, dashboardVars, fieldStats, formatUnit, gridArea, interpolate, labelValuesQuery, lastValues, levelOf, logFields,
  logsInEnv, logsListQuery, logsSeries, logsStatsRange, mergeTable, panelsInOrder, PHONE, promSeries, pushHistory, rangeSeconds, sampleValue,
  sourceKind, stepSeconds, toCsv, toggleLevel, activeLevels,
} from '../lib/explore.js';
import { ChevronRight, Clock, Copy, ExternalLink, LayoutDashboard, ListTree, Play, Plus, Search, Table, Trash2, Waypoints, X, ZoomIn, ZoomOut, ChartLine, Save } from './icons.jsx';
import TimeChart from './TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Loading, ModuleLink, Segmented } from './ui.jsx';

const subscribe = (cb) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

/** True on a phone-sized screen; follows rotation and resizes. */
export function usePhone() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);
}

const UI_KEY = 'oop-ui:explorer';
const uiListeners = new Set();
function readUi() {
  try { return localStorage.getItem(UI_KEY) === 'grafana' ? 'grafana' : 'native'; } catch { return 'native'; }
}

/**
 * Which explorer a larger screen shows: 'native' (default) or 'grafana',
 * remembered per browser. Phones always get the native one.
 */
export function useExplorerUi() {
  const phone = usePhone();
  const ui = useSyncExternalStore((cb) => { uiListeners.add(cb); return () => uiListeners.delete(cb); }, readUi, () => 'native');
  const set = useCallback((v) => {
    try { localStorage.setItem(UI_KEY, v); } catch { /* private window: this page only */ }
    uiListeners.forEach((cb) => cb());
  }, []);
  return [phone ? 'native' : ui, set, phone];
}

/** The Native / Grafana switch shown on the explorer pages of larger screens. */
export function ExplorerSwitch() {
  const [ui, set, phone] = useExplorerUi();
  if (phone) return null;
  return <Segmented options={[['native', 'Native'], ['grafana', 'Grafana']]} value={ui} onChange={set} />;
}

/** The ?q= of the page, and a setter that keeps the other params. */
function useQueryParam(fallback) {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || fallback;
  const set = useCallback((v) => {
    const next = new URLSearchParams(params);
    if (v && v !== fallback) next.set('q', v);
    else next.delete('q');
    setParams(next, { replace: true });
  }, [params, setParams, fallback]);
  return [q, set];
}

/** A list kept in localStorage (query history), newest first. */
function useHistory(key) {
  const [list, setList] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
  });
  const push = useCallback((q) => setList((cur) => {
    const next = pushHistory(cur, q);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage blocked */ }
    return next;
  }), [key]);
  const clear = useCallback(() => {
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
    setList([]);
  }, [key]);
  return [list, push, clear];
}

/** Recent queries, one click to run again (Grafana's query history). */
function History({ list, onPick, onClear }) {
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;
  return (
    <div className="nx-history">
      <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}><Clock />Recent</button>
      {open && (
        <div className="nx-history-pop" role="menu">
          {list.map((q) => (
            <button key={q} type="button" role="menuitem" className="mono" title={q} onClick={() => { setOpen(false); onPick(q); }}>{q}</button>
          ))}
          <button type="button" className="nx-history-clear" onClick={() => { setOpen(false); onClear(); }}><Trash2 />Clear history</button>
        </div>
      )}
    </div>
  );
}

const LEVEL_COLOR = { error: '--error', warn: '--warn', info: '--c1', debug: '--text-3', unknown: '--text-3' };

function levelColor(name) {
  return LEVEL_COLOR[levelOf({ level: name })];
}

/**
 * Suggestion sources for the query boxes, cached per range: log fields and
 * the values of each field; metric names, functions, labels and values.
 */
function useSuggest(lang, range) {
  return useMemo(() => {
    const cache = new Map();
    const get = (k, load) => { if (!cache.has(k)) cache.set(k, load().catch(() => [])); return cache.get(k); };
    if (lang === 'logs') {
      return (c) => (c.kind === 'value'
        ? get(`v:${c.field}`, () => api.logFields({ field: c.field, range }).then((r) => (r.values || []).map((v) => v.value).filter(Boolean)))
        : get('f', () => api.logFields({ range }).then((r) => [...(r.fields || []).map((f) => f.value), ...LOGS_KEYWORDS])));
    }
    return (c) => {
      if (c.kind === 'labelValue') return get(`v:${c.metric}:${c.label}`, () => api.metricLabels({ label: c.label, match: c.metric || undefined, range }).then((r) => r.values || []));
      if (c.kind === 'label') return get(`l:${c.metric}`, () => api.metricLabels({ label: '*', match: c.metric || undefined, range }).then((r) => (r.values || []).filter((x) => x !== '__name__')));
      return get('m', () => api.metricLabels({ label: '__name__', range }).then((r) => [...(r.values || []), ...PROM_FUNCTIONS, ...PROM_KEYWORDS, ...RANGE_WINDOWS]));
    };
  }, [lang, range]);
}

/** The query box: grows with the text, suggests as you type, runs on Enter (Shift+Enter for a new line). */
function QueryBox({ value, onRun, placeholder, label = 'Query', onRemove, lang = 'logs', suggest }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <form className="mx-query" onSubmit={(e) => { e.preventDefault(); onRun(text.trim()); }}>
      <QueryInput value={text} onChange={setText} onRun={onRun} placeholder={placeholder} label={label} lang={lang} suggest={suggest} />
      <button className="btn primary" aria-label="Run query" title="Run query (Enter)"><Play /></button>
      {onRemove && <button type="button" className="btn icon" aria-label={`Remove ${label}`} title="Remove query" onClick={onRemove}><X /></button>}
    </form>
  );
}

const time = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function copy(text) {
  try { navigator.clipboard?.writeText(text); } catch { /* no clipboard */ }
}

/**
 * Log lines; a click opens every field of the line, each with filter for (+)
 * and filter out (-) buttons when onFilter is given.
 */
export function LogList({ rows, onFilter, wrap = true }) {
  const [open, setOpen] = useState(null);
  const link = useLinkWithFilters();
  if (rows.length === 0) return <Empty icon={Search} title="No logs match">Widen the time range or change the query.</Empty>;
  return (
    <ul className={`mx-logs${wrap ? '' : ' nowrap'}`}>
      {rows.map((r, i) => {
        const lvl = levelOf(r);
        const id = `${r._time}-${i}`;
        const on = open === id;
        return (
          <li key={id} className={`mx-log lvl-${lvl}${on ? ' open' : ''}`}>
            <button type="button" className="mx-log-head" aria-expanded={on} onClick={() => setOpen(on ? null : id)}>
              <span className="mx-log-meta">
                <span className="num">{time(r._time)}</span>
                <span className={`mx-lvl lvl-${lvl}`}>{r.severity_text || r.level || lvl}</span>
                {r['service.name'] && <span className="ellipsis">{r['service.name']}</span>}
              </span>
              <span className="mx-log-msg">{r._msg || '(no message)'}</span>
            </button>
            {on && (
              <div className="mx-log-body">
                <table className="nx-fields">
                  <tbody>
                    <tr><th>time</th><td className="mono">{r._time}</td><td /></tr>
                    {logFields(r).map(([k, v]) => (
                      <tr key={k}>
                        <th className="mono">{k}</th>
                        <td className="mono">{String(v)}</td>
                        <td className="nx-field-acts">
                          {onFilter && <>
                            <button type="button" className="btn icon sm" title="Filter for value" aria-label={`Filter for ${k}`} onClick={() => onFilter(k, v, false)}><ZoomIn /></button>
                            <button type="button" className="btn icon sm" title="Filter out value" aria-label={`Filter out ${k}`} onClick={() => onFilter(k, v, true)}><ZoomOut /></button>
                          </>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="row" style={{ gap: 8 }}>
                  {r.trace_id && <ModuleLink className="btn sm" to={link(`/traces/${r.trace_id}`)}><Waypoints />View trace</ModuleLink>}
                  <button type="button" className="btn sm" onClick={() => copy(r._msg || '')}><Copy />Copy line</button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Top values of each field over the loaded lines; a click filters for the value. */
function FieldStats({ rows, onFilter }) {
  const stats = useMemo(() => fieldStats(rows), [rows]);
  if (stats.length === 0) return <span className="subtle small">Fields show up once lines load.</span>;
  return (
    <div className="nx-stats">
      {stats.map((f) => (
        <details key={f.field} open={['service.name', 'severity_text'].includes(f.field)}>
          <summary className="mono">{f.field}</summary>
          <ul>
            {f.values.map(([v, n]) => (
              <li key={v}>
                <button type="button" title={`Filter for ${f.field} = ${v}`} onClick={() => onFilter(f.field, v, false)}>
                  <span className="ellipsis mono">{v}</span>
                  <span className="num subtle">{Math.round((n / f.total) * 100)}%</span>
                  <i style={{ width: `${(n / f.total) * 100}%` }} />
                </button>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const LEVELS = [['error', 'Error'], ['warn', 'Warning'], ['info', 'Info'], ['debug', 'Debug']];

/**
 * Log explorer: LogsQL, level chips, the volume over time, the lines with
 * filter for / filter out, field stats (larger screens), live tail, newest or
 * oldest first, wrap, download and query history.
 */
export function NativeLogs() {
  const { range, env } = useFilters();
  const logSuggest = useSuggest('logs', range);
  const phone = usePhone();
  const [q, setQ] = useQueryParam('*');
  const [limit, setLimit] = useState(100);
  const [order, setOrder] = useState('desc');
  const [wrap, setWrap] = useState(true);
  const [live, setLive] = useState(false);
  const [tick, setTick] = useState(0);
  const [history, remember, clearHistory] = useHistory('oop-ui:logs-history');
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [live]);
  const full = logsInEnv(q, env);
  const stepS = stepSeconds(range);
  const volume = useAsync(() => api.queryLogs({ query: logsStatsRange(`${full} | stats by (severity_text) count() as logs`, stepS), range, limit: 500 }), [full, range, tick]);
  const listQuery = /\|\s*(sort|stats|limit|head)\b/.test(full) ? full : `${full} | sort by (_time ${order})`;
  const lines = useAsync(() => api.queryLogs({ query: listQuery, range, limit }), [listQuery, range, limit, tick]);
  const series = useMemo(() => logsSeries(volume.data?.result || [], '{{severity_text}}').map((s) => ({ ...s, color: levelColor(s.name) })), [volume.data]);
  const total = series.reduce((n, s) => n + s.points.reduce((a, [, v]) => a + v, 0), 0);
  const rows = lines.data?.result || [];
  const run = (v) => { setLimit(100); setQ(v || '*'); remember(v); };
  const filter = (k, v, exclude) => run(addFieldFilter(q, k, v, exclude));
  const tools = (
    <div className="nx-tools">
      <Segmented options={[['desc', 'Newest first'], ['asc', 'Oldest first']]} value={order} onChange={setOrder} />
      {!phone && <Segmented options={[['wrap', 'Wrap'], ['line', 'One line']]} value={wrap ? 'wrap' : 'line'} onChange={(v) => setWrap(v === 'wrap')} />}
      <button type="button" className={`btn sm${live ? ' primary' : ''}`} aria-pressed={live} title="Run the query every 5 s" onClick={() => setLive(!live)}>
        <span className={`nx-live${live ? ' on' : ''}`} />{live ? 'Live' : 'Live tail'}
      </button>
      {rows.length > 0 && !phone && <>
        <button type="button" className="btn sm" title="Download the loaded lines as CSV" onClick={() => download('logs.csv', toCsv(rows), 'text/csv')}><Save />CSV</button>
        <button type="button" className="btn sm" title="Download the loaded lines as JSON" onClick={() => download('logs.json', JSON.stringify(rows, null, 2), 'application/json')}><Save />JSON</button>
      </>}
    </div>
  );
  return (
    <div className="mx nx">
      <div className="nx-qrow">
        <QueryBox value={q} onRun={run} placeholder='service.name:="checkout" AND error' lang="logs" suggest={logSuggest} />
        <History list={history} onPick={run} onClear={clearHistory} />
      </div>
      <div className="mx-chips" role="group" aria-label="Filter by level">
        {LEVELS.map(([id, label]) => {
          const on = activeLevels(q).has(id);
          return <button key={id} type="button" className={`mx-chip lvl-${id}${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setQ(toggleLevel(q, id))}><i />{label}</button>;
        })}
      </div>
      <ErrorText error={lines.error || volume.error} />
      <Card title="Log volume" hint={volume.data ? `${total.toLocaleString()} logs` : undefined}>
        {volume.loading && !volume.data ? <Loading rows={2} /> : series.length === 0 ? <span className="subtle small">No logs in the range.</span>
          : <TimeChart series={series} step={stepS} stacked height={phone ? 130 : 150} format={(v) => Math.round(v).toLocaleString()} />}
      </Card>
      <div className={phone ? 'mx' : 'nx-split'}>
        {!phone && (
          <Card title="Fields" tip="Top values in the loaded lines. Click a value to filter for it." className="nx-side">
            <FieldStats rows={rows} onFilter={filter} />
          </Card>
        )}
        <Card tight title="Logs" hint={lines.data ? `${rows.length} ${order === 'desc' ? 'newest' : 'oldest'}` : undefined} actions={tools}>
          {lines.loading && !lines.data ? <Loading rows={6} /> : <LogList rows={rows} onFilter={filter} wrap={wrap} />}
          {rows.length >= limit && limit < 1000 && <div className="mx-more"><button type="button" className="btn" onClick={() => setLimit(limit < 500 ? 500 : 1000)}>Show up to {limit < 500 ? 500 : 1000}</button></div>}
        </Card>
      </div>
    </div>
  );
}

/**
 * Metrics browser (Grafana's): pick a metric, then label values, and use the
 * selector it builds as the query.
 */
function MetricsBrowser({ range, onUse, onClose }) {
  const [metric, setMetric] = useState('');
  const [find, setFind] = useState('');
  const [label, setLabel] = useState('');
  const [picked, setPicked] = useState({});
  const names = useAsync(() => api.metricLabels({ label: '__name__', range }), [range]);
  const match = metric ? metric : '';
  const labels = useAsync(() => (metric ? api.metricLabels({ label: '*', match, range }) : Promise.resolve({ values: [] })), [metric, range]);
  const values = useAsync(() => (metric && label ? api.metricLabels({ label, match, range }) : Promise.resolve({ values: [] })), [metric, label, range]);
  const shown = (names.data?.values || []).filter((n) => !find || n.toLowerCase().includes(find.toLowerCase())).slice(0, 300);
  const sel = buildSelector(metric, picked);
  const toggle = (v) => {
    const cur = new Set(picked[label] || []);
    if (cur.has(v)) cur.delete(v); else cur.add(v);
    setPicked({ ...picked, [label]: [...cur] });
  };
  return (
    <Card title="Metrics browser" actions={<button type="button" className="btn icon sm" aria-label="Close the metrics browser" onClick={onClose}><X /></button>}>
      <div className="nx-browser">
        <div>
          <div className="nx-col-h">1. Metric</div>
          <input className="input" placeholder="Search metrics" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search metrics" />
          <ul className="nx-pick">
            {names.loading && !names.data ? <li className="subtle small">Loading…</li> : shown.map((n) => (
              <li key={n}><button type="button" className={`mono${n === metric ? ' on' : ''}`} onClick={() => { setMetric(n); setLabel(''); setPicked({}); }}>{n}</button></li>
            ))}
          </ul>
        </div>
        <div>
          <div className="nx-col-h">2. Label</div>
          <ul className="nx-pick">
            {!metric ? <li className="subtle small">Pick a metric.</li> : (labels.data?.values || []).filter((l) => l !== '__name__').map((l) => (
              <li key={l}><button type="button" className={`mono${l === label ? ' on' : ''}`} onClick={() => setLabel(l)}>{l}{picked[l]?.length ? ` (${picked[l].length})` : ''}</button></li>
            ))}
          </ul>
        </div>
        <div>
          <div className="nx-col-h">3. Values</div>
          <ul className="nx-pick">
            {!label ? <li className="subtle small">Pick a label.</li> : (values.data?.values || []).slice(0, 300).map((v) => (
              <li key={v}><label className="mono"><input type="checkbox" checked={(picked[label] || []).includes(v)} onChange={() => toggle(v)} />{v}</label></li>
            ))}
          </ul>
        </div>
      </div>
      <div className="nx-browser-foot">
        <code className="mono ellipsis" title={sel}>{sel}</code>
        <button type="button" className="btn" disabled={!metric} onClick={() => onUse(sel)}>Use query</button>
        <button type="button" className="btn primary" disabled={!metric} onClick={() => onUse(`sum by (${Object.keys(picked).filter((k) => picked[k].length)[0] || 'job'}) (rate(${sel}[5m]))`)}>Use as rate</button>
      </div>
    </Card>
  );
}

const LETTERS = 'ABCDEFGH';

/** One metric query's result, run on its own. */
function useMetricQuery(q, range, legend) {
  // The environment picker scopes metrics too (the API adds the filter).
  const { env } = useFilters();
  const res = useAsync(() => (q ? api.queryMetrics({ query: q, range, env: env || undefined }) : Promise.resolve(null)), [q, range, env]);
  const series = useMemo(() => promSeries(res.data?.result || [], legend), [res.data, legend]);
  return { ...res, series };
}

function QueryResult({ q, letter, range, legend, onSeries }) {
  const r = useMetricQuery(q, range, legend);
  useEffect(() => { onSeries(letter, r.series, r.data, r.error, r.loading); }, [r.series, r.data, r.error, r.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Metrics explorer: MetricsQL queries A, B, C... (kept in the URL as q
 * params), each with its legend format, a metrics browser, graph or table.
 */
export function NativeMetrics({ defaultQuery }) {
  const { range } = useFilters();
  const promSuggest = useSuggest('prom', range);
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const qs = params.getAll('q');
  const queries = qs.length ? qs : [defaultQuery];
  const legends = params.getAll('lf');
  const [view, setView] = useState('graph');
  const [browser, setBrowser] = useState(false);
  const [results, setResults] = useState({});
  const [history, remember, clearHistory] = useHistory('oop-ui:metrics-history');
  const write = (qList, lfList) => {
    const next = new URLSearchParams(params);
    next.delete('q');
    next.delete('lf');
    const single = qList.length === 1 && qList[0] === defaultQuery && !(lfList[0]);
    if (!single) {
      qList.forEach((x, i) => { next.append('q', x); next.append('lf', lfList[i] || ''); });
    }
    setParams(next, { replace: true });
  };
  const setQuery = (i, v) => {
    const qList = [...queries];
    qList[i] = v || defaultQuery;
    remember(v);
    write(qList, queries.map((_, j) => legends[j] || ''));
  };
  const setLegend = (i, v) => write(queries, queries.map((_, j) => (j === i ? v : legends[j] || '')));
  const add = (v = '') => write([...queries, v || queries[queries.length - 1]], [...queries.map((_, j) => legends[j] || ''), '']);
  const remove = (i) => write(queries.filter((_, j) => j !== i), queries.map((_, j) => legends[j] || '').filter((_, j) => j !== i));
  const onSeries = useCallback((letter, series, data, error, loading) => setResults((cur) => ({ ...cur, [letter]: { series, data, error, loading } })), []);
  const all = queries.flatMap((_, i) => (results[LETTERS[i]]?.series || []).map((s) => ({ ...s, name: queries.length > 1 ? `${LETTERS[i]}: ${s.name}` : s.name })));
  const step = Math.max(0, ...queries.map((_, i) => results[LETTERS[i]]?.data?.step_seconds || 0));
  const loading = queries.some((_, i) => !results[LETTERS[i]] || (results[LETTERS[i]].loading && !results[LETTERS[i]].data));
  const totalSeries = queries.reduce((n, _, i) => n + (results[LETTERS[i]]?.data?.series || 0), 0);
  const shownSeries = queries.reduce((n, _, i) => n + (results[LETTERS[i]]?.data?.result || []).length, 0);
  return (
    <div className="mx nx">
      {queries.map((q, i) => (
        <div key={i} className="nx-mq">
          <span className="nx-letter" aria-hidden>{LETTERS[i]}</span>
          <QueryBox value={q} label={`Query ${LETTERS[i]}`} onRun={(v) => setQuery(i, v)} placeholder="sum by (service_name) (rate(...))" lang="prom" suggest={promSuggest}
            onRemove={queries.length > 1 ? () => remove(i) : undefined} />
          {!phone && <input className="input mono nx-legend" placeholder="Legend, e.g. {{service_name}}" aria-label={`Legend of query ${LETTERS[i]}`}
            defaultValue={legends[i] || ''} key={`${i}-${legends[i] || ''}`} onBlur={(e) => e.target.value !== (legends[i] || '') && setLegend(i, e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setLegend(i, e.currentTarget.value)} />}
          <QueryResult q={q} letter={LETTERS[i]} range={range} legend={legends[i] || ''} onSeries={onSeries} />
        </div>
      ))}
      <div className="nx-tools">
        {queries.length < LETTERS.length && <button type="button" className="btn sm" onClick={() => add()}><Plus />Add query</button>}
        <button type="button" className={`btn sm${browser ? ' primary' : ''}`} onClick={() => setBrowser(!browser)}><ListTree />Metrics browser</button>
        <History list={history} onPick={(v) => setQuery(0, v)} onClear={clearHistory} />
        <span className="grow" />
        <Segmented options={[['graph', 'Graph'], ['table', 'Table']]} value={view} onChange={setView} />
      </div>
      {browser && <MetricsBrowser range={range} onClose={() => setBrowser(false)} onUse={(sel) => { setBrowser(false); if (queries.length === 1 && queries[0] === defaultQuery) setQuery(0, sel); else add(sel); }} />}
      {queries.map((_, i) => results[LETTERS[i]]?.error && <ErrorText key={i} error={results[LETTERS[i]].error} />)}
      {queries.map((q, i) => {
        // Data reliability: say when a by-label does not exist (PromQL drops
        // it silently) and when the answer was cut to the first series.
        const d = results[LETTERS[i]]?.data;
        const missing = missingGroupLabels(q, d?.result);
        const tag = queries.length > 1 ? `Query ${LETTERS[i]}: ` : '';
        return (
          <Fragment key={`w${i}`}>
            {missing.length > 0 && <Banner kind="warn">{tag}{missing.map((l) => <code key={l}>{l}</code>).reduce((a, b) => [a, ', ', b])} {missing.length > 1 ? 'are not labels' : 'is not a label'} of the series this query reads, so the result is grouped by the other labels only. Open the Metrics browser to see the labels it has.</Banner>}
            {d?.truncated && <Banner kind="warn">{tag}showing {(d.result || []).length} of {d.series} series; narrow the query (a filter or fewer by-labels) to see the rest.</Banner>}
          </Fragment>
        );
      })}
      <Card title={view === 'graph' ? 'Graph' : 'Last values'} hint={!loading ? (shownSeries < totalSeries ? `${shownSeries} of ${totalSeries} series` : `${totalSeries} series`) : undefined}
        actions={view === 'graph' ? <ChartLine /> : <Table />}>
        {loading && all.length === 0 ? <Loading rows={3} /> : all.length === 0 ? <span className="subtle small">No data for this query in the range.</span>
          : view === 'graph' ? <TimeChart series={all} step={step} height={phone ? 220 : 320} maxSeries={phone ? 12 : 20} format={(v) => formatUnit('short', v)} />
            : <ValuesTable rows={lastValues(all)} />}
      </Card>
    </div>
  );
}

function ValuesTable({ rows }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th className="first">Series</th><th className="right">Last value</th><th className="right last">At</th></tr></thead>
        <tbody>{rows.slice(0, 200).map((r) => (
          <tr key={r.name}>
            <td className="first mono" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.name}</td>
            <td className="right num">{formatUnit('short', r.value)}</td>
            <td className="right num last subtle">{r.t ? new Date(r.t * 1000).toLocaleTimeString() : '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** Dashboards list: the same dashboards as Grafana's list. */
export function NativeDashboards() {
  const list = useAsync(() => api.grafanaDashboards(), []);
  const link = useLinkWithFilters();
  if (list.loading && !list.data) return <Loading rows={4} />;
  const rows = list.data || [];
  return (
    <div className="mx">
      <ErrorText error={list.error} />
      {rows.length === 0 && !list.error ? <Empty icon={LayoutDashboard} title="No dashboards yet" /> : (
        <ul className="mx-list">
          {rows.map((d) => (
            <li key={d.uid}>
              <ModuleLink to={link(`/dashboards?d=${encodeURIComponent(d.uid)}`)}>
                <span className="grow">
                  <span className="strong">{d.title}</span>
                  {d.tags?.length > 0 && <span className="row" style={{ gap: 4, marginTop: 4 }}>{d.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>}
                </span>
                <ChevronRight />
              </ModuleLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A dashboard variable as a select, with its values from the metrics store. */
function VarSelect({ v, value, onChange, range }) {
  const lv = labelValuesQuery(v.query);
  const vals = useAsync(() => (lv ? api.metricLabels({ label: lv.label, match: lv.match, range }) : Promise.resolve({ values: (v.options || []).map((o) => o.value) })), [v.name, range]);
  const options = (vals.data?.values || []).filter((x) => x !== '$__all');
  const cur = value.length === 1 ? value[0] : value.includes('$__all') ? '$__all' : value[0];
  return (
    <label className="mx-var">
      <span>{v.label || v.name}</span>
      <select className="input" value={cur} onChange={(e) => onChange(e.target.value)}>
        {(v.includeAll || options.length === 0) && <option value="$__all">All</option>}
        {cur && cur !== '$__all' && !options.includes(cur) && <option value={cur}>{cur}</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

const unitOf = (p) => p.fieldConfig?.defaults?.unit;

/** Runs a panel's queries; returns { data, error, loading }. */
function usePanelData(panel, vars, range, tick) {
  const stepS = stepSeconds(range);
  const ctx = { stepS, rangeS: rangeSeconds(range) };
  const kind = sourceKind(panel);
  const targets = (panel.targets || []).filter((t) => !t.hide && (t.expr || t.query));
  const key = JSON.stringify([panel.id, vars, range, tick]);
  return useAsync(async () => {
    if (kind === 'metrics') {
      const instant = panel.type === 'table' || panel.type === 'stat' || panel.type === 'gauge' || panel.type === 'bargauge';
      const out = await Promise.all(targets.map((t) => api.queryMetrics({ query: interpolate(t.expr, vars, ctx), range, step: instant ? undefined : stepS, instant: instant || t.instant ? 'true' : undefined })
        .then((r) => [t, r.result || []])));
      return { kind, out };
    }
    if (kind === 'logs') {
      if (panel.type === 'logs') {
        const t = targets[0];
        const r = await api.queryLogs({ query: logsListQuery(interpolate(t.expr, vars, ctx)), range, limit: Math.min(t.maxLines || 100, 200) });
        return { kind, rows: r.result || [] };
      }
      const out = await Promise.all(targets.map((t) => api.queryLogs({ query: logsStatsRange(interpolate(t.expr, vars, ctx), stepS), range, limit: 500 }).then((r) => [t, r.result || []])));
      return { kind, out, logsStats: true };
    }
    return { kind };
  }, [key]);
}

function Panel({ panel, vars, range, tick, grafanaUrl, style, chartHeight = 170 }) {
  const res = usePanelData(panel, vars, range, tick);
  const unit = unitOf(panel);
  const fmt = (v) => formatUnit(unit, v);
  const d = res.data;
  let body = null;
  if (res.loading && !d) body = <Loading rows={2} />;
  else if (d?.kind === 'other' || !d) {
    body = <span className="subtle small">This panel is shown in Grafana only. <a href={grafanaUrl} target="_blank" rel="noreferrer">Open the dashboard</a>.</span>;
  } else if (panel.type === 'logs') {
    body = <LogList rows={d.rows} />;
  } else if (panel.type === 'table') {
    const organize = (panel.transformations || []).find((t) => t.id === 'organize')?.options || {};
    const t = mergeTable(d.out.map(([tg, r]) => [tg.refId, r]), organize);
    const unitBy = Object.fromEntries((panel.fieldConfig?.overrides || []).filter((o) => o.matcher?.id === 'byName')
      .map((o) => [o.matcher.options, o.properties?.find((x) => x.id === 'unit')?.value]));
    const first = t.columns.find((c) => c.numeric);
    const rows = [...t.rows].sort((a, b) => (b[first?.key] ?? -1) - (a[first?.key] ?? -1)).slice(0, 50);
    // Phone width: the label columns share one two-line cell, so the numbers fit.
    const labels = t.columns.filter((c) => !c.numeric);
    const nums = t.columns.filter((c) => c.numeric);
    body = rows.length === 0 ? <span className="subtle small">No data in the range.</span> : (
      <div className="table-wrap">
        <table className="table mx-table">
          <thead><tr><th className="first">{labels.map((c) => c.name).join(' / ')}</th>{nums.map((c, i) => <th key={c.key} className={`right ${i === nums.length - 1 ? 'last' : ''}`}>{c.name}</th>)}</tr></thead>
          <tbody>{rows.map((r, j) => (
            <tr key={j}>
              <td className="first">{labels.map((c, i) => <div key={c.key} className={i === 0 ? 'strong' : 'subtle small'}>{r[c.key] ?? ''}</div>)}</td>
              {nums.map((c, i) => <td key={c.key} className={`right num ${i === nums.length - 1 ? 'last' : ''}`}>{formatUnit(unitBy[c.name] || unit, r[c.key], true)}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    );
  } else if (panel.type === 'stat' || panel.type === 'gauge' || panel.type === 'bargauge') {
    const vals = d.out.flatMap(([, r]) => r.map(sampleValue)).filter((v) => v !== null);
    body = <div className="mx-stat">{vals.length ? fmt(vals[0]) : '—'}</div>;
  } else {
    const series = d.logsStats
      ? d.out.flatMap(([t, rows]) => logsSeries(rows, t.legendFormat)).map((s) => ({ ...s, color: levelColor(s.name) }))
      : d.out.flatMap(([t, r]) => promSeries(r, t.legendFormat));
    body = series.length === 0 ? <span className="subtle small">No data in the range.</span>
      : <TimeChart series={series} step={stepSeconds(range)} height={chartHeight} stacked={d.logsStats} format={fmt} axisFormat={(v) => formatUnit(unit, v, true)} />;
  }
  return (
    <Card title={panel.title || 'Panel'} tight={panel.type === 'table' || panel.type === 'logs'} style={style}>
      {res.error && <ErrorText error={res.error} />}
      {body}
    </Card>
  );
}

/**
 * A Grafana dashboard drawn by the portal: its variables as selects (kept in
 * the URL as var-<name>, like Grafana), its panels one under the other, and
 * the dashboard's own refresh.
 */
export function NativeDashboard({ uid, vars: fixed = {}, grafanaUrl }) {
  const { range } = useFilters();
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const dash = useAsync(() => api.grafanaDashboard(uid), [uid]);
  const d = dash.data?.dashboard;
  const fromUrl = {};
  for (const [k, v] of params) if (k.startsWith('var-')) fromUrl[k.slice(4)] = v;
  const vars = useMemo(() => (d ? dashboardVars(d, { ...fromUrl, ...fixed }) : {}), [d, JSON.stringify(fromUrl), JSON.stringify(fixed)]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tick, setTick] = useState(0);
  const every = /^(\d+)([smh])$/.exec(d?.refresh || '');
  const ms = every ? Number(every[1]) * { s: 1000, m: 60000, h: 3600000 }[every[2]] : 0;
  useEffect(() => {
    if (!ms) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), Math.max(ms, 10000));
    return () => clearInterval(t);
  }, [ms]);
  if (dash.loading && !d) return <Loading rows={6} />;
  if (dash.error) return <ErrorText error={dash.error} />;
  const setVar = (name, v) => {
    const next = new URLSearchParams(params);
    if (!v || v === '$__all') next.delete(`var-${name}`);
    else next.set(`var-${name}`, v);
    setParams(next, { replace: true });
  };
  const editable = (d.templating?.list || []).filter((v) => v.name && v.hide !== 2 && fixed[v.name] === undefined && (v.type === 'query' || v.type === 'custom'));
  return (
    <div className="mx">
      {editable.length > 0 && (
        <div className="mx-vars">{editable.map((v) => <VarSelect key={v.name} v={v} value={vars[v.name] || ['$__all']} range={range} onChange={(x) => setVar(v.name, x)} />)}</div>
      )}
      <div className={phone ? 'mx' : 'nx-grid'}>
        {panelsInOrder(d).map((p) => {
          const area = gridArea(p);
          return <Panel key={p.id} panel={p} vars={vars} range={range} tick={tick} grafanaUrl={grafanaUrl}
            style={phone ? undefined : { gridColumn: area.gridColumn }} chartHeight={phone ? 170 : Math.max(140, area.minHeight - 80)} />;
        })}
      </div>
      <a className="btn mx-grafana" href={grafanaUrl} target="_blank" rel="noreferrer"><ExternalLink />Open in Grafana</a>
    </div>
  );
}
