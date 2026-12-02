// Phone explorers (components/MobileExplore.jsx): the log explorer, the
// metrics explorer and the dashboards drawn by the portal itself on phones,
// where Grafana's own UI does not fit. They do what the Grafana pages do,
// through the BFF's /api/query/logs and /api/query/metrics, and read the
// dashboards' JSON from Grafana so a dashboard keeps its panels and queries.
// Pure functions, tested in explore.test.js.

export const PHONE = '(max-width: 760px)';

const SECONDS = { m: 60, h: 3600, d: 86400 };

/** '15m' -> 900, '24h' -> 86400, '7d' -> 604800. */
export function rangeSeconds(range) {
  const m = /^(\d+)([mhd])$/.exec(range || '');
  return m ? Number(m[1]) * SECONDS[m[2]] : 3600;
}

/** The step the BFF uses for a range: at most 300 points, at least a minute. */
export function stepSeconds(range) {
  return Math.max(60, Math.ceil(rangeSeconds(range) / 300));
}

const reEscape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text a dashboard variable stands for in a query: a regex alternation. */
function varText(v) {
  const vals = Array.isArray(v) ? v : [v];
  if (vals.length === 0 || vals.includes('$__all') || vals.includes('')) return '.*';
  return vals.map(reEscape).join('|');
}

/**
 * Replaces Grafana's variables in a query: the dashboard's own ($service,
 * ${service:regex}, [[service]]) and the built-in interval and range ones.
 */
export function interpolate(expr, vars = {}, { stepS = 60, rangeS = 3600 } = {}) {
  const builtins = {
    __interval_ms: String(stepS * 1000),
    __interval: `${stepS}s`,
    __rate_interval: `${Math.max(stepS * 4, 60)}s`,
    __range_s: String(rangeS),
    __range_ms: String(rangeS * 1000),
    __range: `${rangeS}s`,
  };
  const value = (name) => (name in builtins ? builtins[name] : name in vars ? varText(vars[name]) : null);
  return String(expr)
    .replace(/\$\{(\w+)(?::\w+)?\}/g, (all, n) => value(n) ?? all)
    .replace(/\[\[(\w+)\]\]/g, (all, n) => value(n) ?? all)
    .replace(/\$(\w+)/g, (all, n) => {
      // Longest name first: $__interval_ms is not $__interval followed by "_ms".
      if (value(n) !== null) return value(n);
      return all;
    });
}

/** "{{service_name}} {{span_name}}" with a series' labels. */
export function legend(format, metric = {}) {
  if (format && format !== '__auto') return format.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => metric[k] ?? '');
  const labels = Object.entries(metric).filter(([k]) => k !== '__name__');
  if (labels.length === 0) return metric.__name__ || 'value';
  return labels.map(([k, v]) => (labels.length === 1 ? v : `${k}=${v}`)).join(', ');
}

/** /api/query/metrics range result -> TimeChart series. */
export function promSeries(result = [], legendFormat = '') {
  return result.map((r) => ({
    name: legend(legendFormat, r.metric),
    points: (r.values || []).map(([t, v]) => [Number(t), Number(v)]).filter(([, v]) => Number.isFinite(v)),
  })).filter((s) => s.points.length > 0);
}

/** Last value of an instant (or range) sample. */
export function sampleValue(r) {
  const v = r?.value?.[1] ?? r?.values?.at(-1)?.[1];
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A LogsQL stats query over time: Grafana's "stats range" adds the time
 * bucket to the stats grouping, and so does this.
 */
export function logsStatsRange(expr, stepS) {
  const q = String(expr);
  if (/_time:\d/.test(q)) return q;
  if (/\|\s*stats\s+by\s*\(/.test(q)) return q.replace(/\|\s*stats\s+by\s*\(/, `| stats by (_time:${stepS}s, `);
  return q.replace(/\|\s*stats\s+/, `| stats by (_time:${stepS}s) `);
}

/**
 * Rows of a stats-over-time query -> series: the numeric field is the value,
 * the other fields (but _time) name the series.
 */
export function logsSeries(rows = [], legendFormat = '') {
  if (rows.length === 0) return [];
  const keys = Object.keys(rows[0]).filter((k) => k !== '_time');
  const valueKey = keys.find((k) => rows.every((r) => r[k] === undefined || Number.isFinite(Number(r[k])))) || keys.at(-1);
  const by = new Map();
  for (const r of rows) {
    const labels = Object.fromEntries(keys.filter((k) => k !== valueKey).map((k) => [k, r[k] ?? '']));
    const name = legend(legendFormat, labels) || 'logs';
    if (!by.has(name)) by.set(name, []);
    by.get(name).push([Math.floor(new Date(r._time).getTime() / 1000), Number(r[valueKey])]);
  }
  return [...by.entries()].map(([name, points]) => ({ name, points: points.sort((a, b) => a[0] - b[0]) }));
}

/**
 * Instant results of several queries joined on their labels, like Grafana's
 * "merge" transformation, with "organize" renames. Returns { columns, rows }.
 */
export function mergeTable(results, { renameByName = {}, excludeByName = {} } = {}) {
  const labelKeys = [];
  const valueKeys = [];
  const rows = new Map();
  for (const [refId, result] of results) {
    const vk = `Value #${refId}`;
    valueKeys.push(vk);
    for (const r of result || []) {
      const labels = Object.fromEntries(Object.entries(r.metric || {}).filter(([k]) => k !== '__name__'));
      for (const k of Object.keys(labels)) if (!labelKeys.includes(k)) labelKeys.push(k);
      const id = JSON.stringify(Object.entries(labels).sort());
      if (!rows.has(id)) rows.set(id, { ...labels });
      rows.get(id)[vk] = sampleValue(r);
    }
  }
  const columns = [...labelKeys, ...valueKeys].filter((k) => !excludeByName[k]).map((k) => ({ key: k, name: renameByName[k] || k, numeric: valueKeys.includes(k) }));
  return { columns, rows: [...rows.values()] };
}

const LEVELS = [
  ['error', /^(error|err|fatal|critical|crit|alert|emerg|panic)/i],
  ['warn', /^warn/i],
  ['info', /^(info|notice|information)/i],
  ['debug', /^(debug|trace|dbg)/i],
];

/** error, warn, info, debug or unknown, from a log row's level fields. */
export function levelOf(row = {}) {
  const t = String(row.level || row.severity_text || row.severity || '').trim();
  for (const [name, re] of LEVELS) if (re.test(t)) return name;
  const n = Number(row.severity_number);
  if (n >= 17) return 'error';
  if (n >= 13) return 'warn';
  if (n >= 9) return 'info';
  if (n >= 1) return 'debug';
  return 'unknown';
}

// Severity texts each level chip matches, in chip order.
const LEVEL_ALTS = {
  error: ['error', 'err', 'fatal', 'critical', 'crit', 'alert', 'emerg', 'panic'],
  warn: ['warn'],
  info: ['info', 'notice'],
  debug: ['debug', 'trace'],
};
const LEVEL_ORDER = Object.keys(LEVEL_ALTS);
// The one severity filter the chips write: severity_text:~"(?i)^warn" or "(?i)^(a|b|...)".
const LEVEL_RX = /severity_text:~"\(\?i\)\^\(?([a-z|]+)\)?"/;

/** One LogsQL filter matching any of the levels (a set): chips combine with OR, not AND. */
function levelsFilter(levels) {
  const alts = LEVEL_ORDER.filter((l) => levels.has(l)).flatMap((l) => LEVEL_ALTS[l]);
  if (!alts.length) return '';
  return `severity_text:~"(?i)^${alts.length === 1 ? alts[0] : `(${alts.join('|')})`}"`;
}

/** The LogsQL filter a level chip adds, matching the severity text. */
export function levelFilter(level) {
  return LEVEL_ALTS[level] ? levelsFilter(new Set([level])) : '';
}

/** Levels whose chip is on in a query (the chips' severity filter, if any). */
export function activeLevels(query) {
  const m = String(query || '').match(LEVEL_RX);
  if (!m) return new Set();
  const alts = new Set(m[1].split('|'));
  return new Set(LEVEL_ORDER.filter((l) => LEVEL_ALTS[l].every((a) => alts.has(a))));
}

/** The query without the chips' severity filter. */
function withoutLevels(q) {
  const m = q.match(LEVEL_RX);
  if (!m) return q;
  const f = m[0];
  if (q === f) return '';
  const wrapped = `${f} AND (`;
  if (q.startsWith(wrapped) && q.endsWith(')')) return q.slice(wrapped.length, -1);
  return q.replace(f, '').replace(/^\s*AND\s+|\s+AND\s*$/g, '').trim();
}

/**
 * A query with a level chip toggled. Every chip that is on goes into ONE
 * severity filter (Warning + Error = warn OR error), wrapping the rest.
 */
export function toggleLevel(query, level) {
  const q = String(query || '').trim();
  if (!LEVEL_ALTS[level]) return q;
  const levels = activeLevels(q);
  if (levels.has(level)) levels.delete(level); else levels.add(level);
  const rest = withoutLevels(q);
  const f = levelsFilter(levels);
  if (!f) return rest || '*';
  return !rest || rest === '*' ? f : `${f} AND (${rest})`;
}

/** Environments of the ?env= filter: one name or a comma-separated list. */
export function envList(env) {
  return [...new Set(String(env || '').split(',').map((e) => e.trim()).filter((e) => /^[a-z0-9-]+$/.test(e)))];
}

/** Narrows a LogsQL query to one or more environments (as the Grafana log explorer does). */
export function logsInEnv(q, env) {
  const envs = envList(env);
  if (!envs.length) return q || '*';
  const f = envs.length === 1 ? `deployment.environment.name:="${envs[0]}"` : `deployment.environment.name:in(${envs.map((e) => `"${e}"`).join(',')})`;
  return `${f}${q && q !== '*' ? ` AND (${q})` : ''}`;
}

/** Newest first and only what a phone shows: the log list's query. */
export function logsListQuery(q) {
  return /\|\s*(sort|stats|limit|head)\b/.test(q) ? q : `${q} | sort by (_time desc)`;
}

/** Fields of a log row worth showing as details, without the internals. */
export function logFields(row = {}) {
  return Object.entries(row).filter(([k, v]) => !['_msg', '_time', '_stream', '_stream_id'].includes(k) && v !== '' && v != null);
}

/** Formats a value in a Grafana unit; compact drops long suffixes (for a chart axis). */
export function formatUnit(unit, v, compact = false) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const n = (x, d = 2) => {
    const a = Math.abs(x);
    if (a >= 1e6) return `${(x / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `${(x / 1e3).toFixed(1)}k`;
    if (a >= 100) return x.toFixed(0);
    if (a >= 10) return x.toFixed(1);
    return x.toFixed(d);
  };
  switch (unit) {
    case 'reqps': return compact ? n(v) : `${n(v)} req/s`;
    case 'percent': return `${n(v, 1)}%`;
    case 'percentunit': return `${n(v * 100, 1)}%`;
    case 'ms': return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${n(v, 1)} ms`;
    case 's': return v < 1 ? `${(v * 1000).toFixed(0)} ms` : `${n(v)} s`;
    case 'bytes': case 'decbytes': {
      const u = ['B', 'KB', 'MB', 'GB', 'TB'];
      let x = v;
      let i = 0;
      while (Math.abs(x) >= 1024 && i < u.length - 1) { x /= 1024; i += 1; }
      return `${n(x, 1)} ${u[i]}`;
    }
    default: return n(v);
  }
}

/** The panels of a dashboard in reading order (rows unfolded, top to bottom, left to right). */
export function panelsInOrder(dashboard = {}) {
  const out = [];
  const walk = (ps) => {
    for (const p of ps || []) {
      if (p.type === 'row') walk(p.panels);
      else out.push(p);
    }
  };
  walk(dashboard.panels);
  return out.sort((a, b) => (a.gridPos?.y ?? 0) - (b.gridPos?.y ?? 0) || (a.gridPos?.x ?? 0) - (b.gridPos?.x ?? 0));
}

/** Kind of a panel's data source: metrics, logs or other. */
export function sourceKind(panel = {}) {
  const t = panel.datasource?.type || panel.targets?.[0]?.datasource?.type || '';
  if (t === 'prometheus' || t.includes('victoriametrics-metrics')) return 'metrics';
  if (t.includes('logs')) return 'logs';
  return 'other';
}

/** Dashboard variables with their current values, as { name: [values] }. */
export function dashboardVars(dashboard = {}, overrides = {}) {
  const out = {};
  for (const v of dashboard.templating?.list || []) {
    if (!v.name) continue;
    if (overrides[v.name] !== undefined && overrides[v.name] !== '') {
      out[v.name] = String(overrides[v.name]).split(',');
      continue;
    }
    const cur = v.current?.value;
    out[v.name] = cur === undefined ? ['$__all'] : Array.isArray(cur) ? cur : [cur];
  }
  return out;
}

/** label_values(metric, label) -> { label, match } for /api/query/metrics/labels. */
export function labelValuesQuery(q) {
  const m = /^\s*label_values\(\s*(?:([^,]+?)\s*,\s*)?(\w+)\s*\)\s*$/.exec(typeof q === 'string' ? q : q?.query || '');
  return m ? { label: m[2], match: m[1] || '' } : null;
}

// ---- Native explorers on every screen (not only phones) -------------------
// The portal's own log and metrics explorers do what Grafana Explore does:
// filter for / filter out a field value, field stats over the loaded lines,
// query history, several metric queries at once and a metrics browser that
// builds the selector. Pure helpers below; the screens live in
// components/NativeExplore.jsx.

const lq = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
// LogsQL field names with characters other than word chars and dots are quoted.
const lfield = (f) => (/^[\w.]+$/.test(f) ? f : lq(f));

/** LogsQL filter for one field value (exclude: filter it out), like Grafana's +/- buttons. */
export function fieldFilter(field, value, exclude = false) {
  return `${exclude ? '-' : ''}${lfield(field)}:=${lq(value)}`;
}

/**
 * A query with a field filter added (Grafana's "Filter for value" and "Filter
 * out value"). The opposite filter is dropped first, an existing one is kept.
 */
export function addFieldFilter(query, field, value, exclude = false) {
  const want = fieldFilter(field, value, exclude);
  const other = fieldFilter(field, value, !exclude);
  let q = String(query || '').trim();
  if (q.split(/\s+AND\s+/).includes(want)) return q;
  if (q.includes(other)) {
    q = q.split(/\s+AND\s+/).filter((p) => p !== other).join(' AND ').trim();
  }
  if (!q || q === '*') return want;
  return `${q} AND ${want}`;
}

// Fields that identify one line (ids, times) say nothing as a distribution.
const NO_STATS = new Set(['_msg', '_time', '_stream', '_stream_id', 'trace_id', 'span_id', 'traceId', 'spanId', 'observed_timestamp', 'time_unix_nano']);
const FIELD_ORDER = ['service.name', 'severity_text', 'level', 'deployment.environment.name', 'host.name', 'k8s.namespace.name', 'k8s.pod.name', 'http.route', 'http.response.status_code'];

/**
 * Top values of each field over the loaded lines (Grafana's log details
 * statistics): [{ field, total, values: [[value, count]] }], fields with too
 * many distinct values (ids, messages) left out.
 */
export function fieldStats(rows = [], { top = 5, maxDistinct = 30 } = {}) {
  const counts = new Map();
  for (const r of rows) {
    for (const [k, v] of Object.entries(r)) {
      if (NO_STATS.has(k) || v === '' || v == null) continue;
      let m = counts.get(k);
      if (!m) counts.set(k, (m = new Map()));
      const s = String(v);
      m.set(s, (m.get(s) || 0) + 1);
    }
  }
  const out = [];
  for (const [field, m] of counts) {
    if (m.size > maxDistinct || (m.size === rows.length && rows.length > 5)) continue;
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    out.push({ field, total, values: [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top) });
  }
  const rank = (f) => {
    const i = FIELD_ORDER.indexOf(f);
    return i < 0 ? FIELD_ORDER.length : i;
  };
  return out.sort((a, b) => rank(a.field) - rank(b.field) || b.total - a.total || a.field.localeCompare(b.field));
}

/** Query history: the new query first, no duplicates, at most max entries. */
export function pushHistory(list = [], q = '', max = 15) {
  const s = String(q || '').trim();
  if (!s || s === '*') return list.slice(0, max);
  return [s, ...list.filter((x) => x !== s)].slice(0, max);
}

const pq = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The selector the metrics browser builds: metric{label="v"} for one value,
 * label=~"a|b" for several (regex-escaped), labels in name order.
 */
export function buildSelector(metric = '', labels = {}) {
  const parts = Object.keys(labels).sort().flatMap((k) => {
    const vals = (labels[k] || []).filter((v) => v !== '');
    if (vals.length === 0) return [];
    if (vals.length === 1) return [`${k}=${pq(vals[0])}`];
    return [`${k}=~${pq(vals.map(reEscape).join('|'))}`];
  });
  const sel = parts.length ? `{${parts.join(', ')}}` : '';
  return `${metric}${sel}` || '{}';
}

/** Last value of each series, for the table view: [{ name, value, t }], biggest first. */
export function lastValues(series = []) {
  return series.map((s) => {
    const p = [...(s.points || [])].reverse().find(([, v]) => v !== null && Number.isFinite(v));
    return { name: s.name, value: p ? p[1] : null, t: p ? p[0] : null };
  }).sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
}

/** Rows as CSV text (Grafana's "Download logs"): columns are the union of the fields. */
export function toCsv(rows = []) {
  const cols = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(cell).join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

/** Grafana's 24-column grid position as CSS grid placement on a 24-column grid. */
export function gridArea(panel = {}) {
  const g = panel.gridPos || {};
  const w = Math.min(24, Math.max(1, Number(g.w) || 24));
  return { gridColumn: `span ${w}`, minHeight: Math.max(2, Number(g.h) || 8) * 28 };
}
