// Native dashboards: the dashboard and panel model on the portal side
// (normalization of old boards, queries, reducers, series shaping, overrides,
// suggestions). Pure, tested in panels.test.js. The API keeps the same shape
// (apps/services/internal/api/dashboards.go); every new field is optional.

import { defaultHeight, freeSpot, packLegacy, widthOf } from './grid.js';
import { builderFor, buildPromQL, builderLegend, parsePromQL, promTitle } from './promql.js';
import { oqlTitle, parseOQL } from './oqlbuild.js';

export const REFS = ['A', 'B', 'C', 'D', 'E'];
export const MAX_PANELS = 50;
export const MAX_ROWS = 20;

export const COLOR_TOKENS = ['ok', 'warn', 'crit', 'info', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
const COLOR_VAR = { ok: '--ok', warn: '--warn', crit: '--error', info: '--info' };

/** CSS variable of a color token (ok, warn, crit, info, c1..c8). */
export function colorVar(token) {
  if (!token) return null;
  if (COLOR_VAR[token]) return COLOR_VAR[token];
  return /^c[1-8]$/.test(token) ? `--${token}` : null;
}

/** CSS variable of the threshold v reaches (the highest one at or below v), or null. */
export function thresholdVar(v, thresholds = []) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  let hit = null;
  for (const t of [...thresholds].sort((a, b) => a.value - b.value)) if (v >= t.value) hit = t;
  return hit ? colorVar(hit.color) : null;
}

export const REDUCERS = [['last', 'Last'], ['avg', 'Mean'], ['max', 'Max'], ['min', 'Min'], ['sum', 'Total'], ['first', 'First']];

/** Reduces points [[t, v]] to one value. */
export function reduce(points = [], how = 'last') {
  const vs = points.map((p) => p[1]).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!vs.length) return null;
  switch (how) {
    case 'avg': return vs.reduce((a, b) => a + b, 0) / vs.length;
    case 'max': return Math.max(...vs);
    case 'min': return Math.min(...vs);
    case 'sum': return vs.reduce((a, b) => a + b, 0);
    case 'first': return vs[0];
    default: return vs[vs.length - 1];
  }
}

/** Change from prev to cur in percent, or null. */
export function deltaPct(cur, prev) {
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  if (prev === 0) return cur === 0 ? 0 : null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/** The queries of a panel: queries[] or the old single query as A. */
export function panelQueries(p = {}) {
  if (Array.isArray(p.queries) && p.queries.length) return p.queries;
  return [{ ref: 'A', query: p.query || '', legend: p.legend || '' }];
}

/** Panel with its queries written back: query/legend mirror A for old clients. */
export function withQueries(p, queries) {
  const qs = queries.map((q, i) => ({ ...q, ref: REFS[i] }));
  const first = qs[0] || { query: '', legend: '' };
  const next = { ...p, queries: qs, query: first.query, legend: first.legend || '' };
  if (qs.length === 1 && !qs[0].hidden && !p.formula) delete next.queries;
  return next;
}

/** A dashboard as the views use it: layouts for every panel, rows and settings present. */
export function normalizeBoard(board) {
  if (!board) return board;
  const rows = Array.isArray(board.rows) ? board.rows : [];
  const ids = new Set(rows.map((r) => r.id));
  const panels = packLegacy((board.panels || []).map((p) => (p.row && !ids.has(p.row) ? { ...p, row: '' } : p)));
  return { ...board, rows, panels, settings: board.settings || {}, variables: board.variables || [], tags: board.tags || [] };
}

/** What a save sends: the board without read-only fields, width kept for old readers. */
export function boardBody(b) {
  const panels = (b.panels || []).map((p) => {
    const out = { ...p, width: widthOf(p.layout?.w ?? 12) };
    if (!out.row) delete out.row;
    return out;
  });
  const body = { title: b.title, description: b.description || '', tags: b.tags || [], panels, variables: b.variables || [] };
  if (b.rows?.length) body.rows = b.rows;
  if (b.settings && Object.keys(b.settings).length) body.settings = b.settings;
  return body;
}

/** Stable text of a board for the unsaved-changes check. */
export function boardKey(b) {
  return b ? JSON.stringify(boardBody(b)) : '';
}

let seq = 0;
export const newId = (prefix = 'p') => {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`;
};

/** A new panel of a source; the caller places it with placePanel. */
export function newPanel(source = 'metrics', viz) {
  const text = source === 'text';
  const v = viz || (text ? 'text' : 'line');
  return {
    id: newId('p'), title: '', source, query: '', legend: '', viz: v, unit: '', width: 1,
    text: text ? '## Notes\nWhat this dashboard is for, who owns it, and the runbook link.' : '',
    options: v === 'number' ? { sparkline: true, reducer: 'last' } : undefined,
  };
}

/** Adds a panel to a board at the first free spot of its section. */
export function placePanel(board, panel, row = '') {
  const section = board.panels.filter((p) => (p.row || '') === row);
  const w = panel.layout?.w ?? (panel.viz === 'number' ? 6 : 12);
  const h = panel.layout?.h ?? defaultHeight(panel.viz);
  const layout = freeSpot(section, w, h);
  const next = { ...panel, row: row || undefined, layout };
  if (!next.row) delete next.row;
  return { ...board, panels: [...board.panels, next] };
}

/** A copy of a panel with a new id, next to the original. */
export function duplicatePanel(board, id) {
  const p = board.panels.find((x) => x.id === id);
  if (!p) return board;
  const copy = { ...structuredClone(p), id: newId('p'), title: `${p.title || 'Panel'} (copy)`.slice(0, 120) };
  return placePanel(board, { ...copy, layout: { w: p.layout.w, h: p.layout.h } }, p.row || '');
}

/** Panel JSON pasted by a person: a clean copy with a new id, or null. */
export function panelFromJSON(text) {
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== 'object' || typeof p.source !== 'string' || typeof p.viz !== 'string') return null;
    const { row, ...rest } = p; // eslint-disable-line no-unused-vars
    return { ...rest, id: newId('p'), layout: p.layout ? { w: p.layout.w, h: p.layout.h } : undefined };
  } catch {
    return null;
  }
}

/** Moves a panel to another section, at its bottom. */
export function movePanelToRow(board, id, row) {
  const p = board.panels.find((x) => x.id === id);
  if (!p) return board;
  const rest = { ...board, panels: board.panels.filter((x) => x.id !== id) };
  return placePanel(rest, { ...p, layout: { w: p.layout.w, h: p.layout.h } }, row || '');
}

/** Removes a row; its panels go to the section above it (or the top). */
export function removeRow(board, rowId) {
  const i = board.rows.findIndex((r) => r.id === rowId);
  if (i < 0) return board;
  const target = i > 0 ? board.rows[i - 1].id : '';
  let next = { ...board, rows: board.rows.filter((r) => r.id !== rowId) };
  for (const p of board.panels.filter((x) => x.row === rowId)) {
    next = { ...next, panels: next.panels.filter((x) => x.id !== p.id) };
    next = placePanel(next, { ...p, layout: { w: p.layout.w, h: p.layout.h } }, target);
  }
  return next;
}

/** Legend text of a PromQL series: {{label}} placeholders, or the labels. */
export function legendOf(format, metric = {}) {
  if (format) return format.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, k) => metric[k] ?? '');
  const labels = Object.entries(metric).filter(([k]) => k !== '__name__');
  if (!labels.length) return metric.__name__ || 'value';
  return labels.length === 1 ? labels[0][1] : `{${labels.map(([k, v]) => `${k}="${v}"`).join(', ')}}`;
}

/**
 * Series of a PromQL answer: [{name, labels, points}]. Instant vectors give
 * one point at time 0, so answers of separate requests pair in formulas.
 */
export function promToSeries(result = [], legend = '', instant = false) {
  return result.map((r) => {
    const raw = instant ? (r.value ? [r.value] : []) : r.values || [];
    const points = raw.map(([t, v]) => [instant ? 0 : Number(t), Number(v)]).filter(([, v]) => Number.isFinite(v));
    const labels = Object.fromEntries(Object.entries(r.metric || {}).filter(([k]) => k !== '__name__'));
    return { name: legendOf(legend, r.metric || {}) || 'value', labels, points };
  });
}

/** Applies overrides by series name: alias and color. */
export function applyOverrides(series = [], overrides = []) {
  if (!overrides?.length) return series;
  return series.map((s) => {
    const o = overrides.find((x) => x.match === s.name);
    if (!o) return s;
    const c = colorVar(o.color);
    return { ...s, name: o.alias || s.name, color: c || s.color, key: s.name };
  });
}

/** Last, mean, max, min and total of a series, for legends and tables. */
export function seriesStats(points = []) {
  return { last: reduce(points, 'last'), avg: reduce(points, 'avg'), max: reduce(points, 'max'), min: reduce(points, 'min'), sum: reduce(points, 'sum') };
}

/**
 * A table from series (metrics, or OQL time series): one column per label
 * (or the series name), then the reduced value; biggest first.
 */
export function seriesTable(series = [], reducer = 'last') {
  const labelKeys = [...new Set(series.flatMap((s) => Object.keys(s.labels || {})))].sort();
  const useLabels = labelKeys.length > 0 && series.every((s) => s.labels);
  const columns = useLabels ? labelKeys.map((k) => ({ key: k, label: k })) : [{ key: 'series', label: 'series' }];
  columns.push({ key: 'value', label: 'value', numeric: true });
  const rows = series.map((s) => ({ ...(useLabels ? Object.fromEntries(labelKeys.map((k) => [k, s.labels?.[k] ?? ''])) : { series: s.name }), value: reduce(s.points, reducer) }))
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return { columns, rows };
}

/** Bars of a table: first text column against the first number. */
export function barsOfTable(table, max = 20) {
  const label = table?.columns?.find((c) => !c.numeric);
  const value = table?.columns?.find((c) => c.numeric);
  if (!value) return null;
  const rows = (table.rows || []).filter((r) => typeof r[value.key] === 'number').slice(0, max);
  const top = Math.max(0, ...rows.map((r) => Math.abs(r[value.key])));
  const name = (r) => (label ? String(r[label.key] ?? '') : '');
  return rows.map((r) => ({ name: name(r) || value.label, value: r[value.key], share: top > 0 ? Math.abs(r[value.key]) / top : 0 }));
}

/** Sorts table rows by a column (numbers numerically, nulls last). */
export function sortRows(rows = [], key, dir = 'desc') {
  const k = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null || x === undefined || x === '') return 1;
    if (y === null || y === undefined || y === '') return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * k;
    return String(x).localeCompare(String(y), undefined, { numeric: true }) * k;
  });
}

/**
 * Upper bound of a histogram bucket name: a Prometheus le ("0.5", "+Inf")
 * or a VictoriaMetrics vmrange ("1.0e+01...1.2e+01"); NaN otherwise.
 */
export function bucketBound(name = '') {
  const s = String(name).trim();
  if (s === '+Inf') return Infinity;
  const vm = /^[-+\d.e]+\.\.\.([-+\d.e]+|\+Inf)$/i.exec(s);
  if (vm) return vm[1] === '+Inf' ? Infinity : Number(vm[1]);
  return s === '' ? NaN : Number(s);
}

/**
 * Heatmap cells from series: one row per series (sorted by its number
 * when names are numbers, e.g. histogram buckets), one column per time.
 */
export function heatmapOf(series = []) {
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p[0])))].sort((a, b) => a - b);
  const idx = new Map(xs.map((t, i) => [t, i]));
  const numeric = series.length > 0 && series.every((s) => !Number.isNaN(bucketBound(s.name)));
  const ordered = numeric ? [...series].sort((a, b) => bucketBound(a.name) - bucketBound(b.name)) : series;
  const rows = ordered.map((s) => {
    const values = new Array(xs.length).fill(null);
    for (const [t, v] of s.points) values[idx.get(t)] = Number.isFinite(v) ? v : null;
    return { name: s.name, values };
  });
  // Prometheus buckets (le) count everything below their bound: when every
  // column grows with the bound, each cell becomes its own bucket's count.
  const cumulative = numeric && rows.length > 1 && xs.every((_, x) => rows.every((r, i) => i === 0 || r.values[x] === null || rows[i - 1].values[x] === null || r.values[x] >= rows[i - 1].values[x]))
    && ordered.some((s) => !/\.\.\./.test(s.name));
  if (cumulative) {
    for (let i = rows.length - 1; i > 0; i -= 1) {
      rows[i].values = rows[i].values.map((v, x) => (v === null || rows[i - 1].values[x] === null ? v : v - rows[i - 1].values[x]));
    }
  }
  let max = 0;
  for (const r of rows) for (const v of r.values) if (v !== null) max = Math.max(max, v);
  return { xs, rows: numeric ? rows.reverse() : rows, max };
}

/** A title suggestion from a panel's first query. */
export function suggestTitle(p = {}) {
  const q = panelQueries(p)[0]?.query || '';
  if (p.source === 'metrics') {
    const b = parsePromQL(q);
    if (b) return promTitle(b);
    const m = /([a-zA-Z_:][a-zA-Z0-9_:]*)\s*\{/.exec(q) || /([a-zA-Z_:][a-zA-Z0-9_:]{3,})/.exec(q);
    return m ? m[1].replace(/_/g, ' ') : '';
  }
  if (['logs', 'spans', 'events'].includes(p.source)) {
    const b = parseOQL(q);
    if (b) return oqlTitle(b);
  }
  return '';
}

/** Whether a source answers rows instead of aggregations (list of logs). */
export function isRowsOQL(query = '') {
  const head = String(query).trim().replace(/^select\s+/i, '').split(/\bfrom\b/i)[0].trim();
  if (!head) return false;
  if (head === '*') return true;
  return !/\(/.test(head) && !/^\d/.test(head);
}

/** Whether a viz draws time on the x axis. */
export const isTimeViz = (viz) => ['line', 'area', 'stacked', 'heatmap'].includes(viz);

/**
 * Quick-start panels for an empty dashboard, from what the account has:
 * metric names it stores and the modules that are on.
 */
export function quickStarts({ metrics = [], modules = {} } = {}) {
  const has = (n) => metrics.includes(n);
  const out = [];
  if (has('oop_red_calls_total')) {
    const srv = 'span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"';
    out.push(
      { key: 'rps', title: 'Requests per second', source: 'metrics', viz: 'area', unit: 'reqps', legend: '{{service_name}}', query: `sum by (service_name) (sum_over_time(oop_red_calls_total{${srv}}[5m])) / 300` },
      { key: 'err', title: 'Error rate', source: 'metrics', viz: 'line', unit: 'percentunit', legend: '{{service_name}}',
        queries: [
          { ref: 'A', query: `sum by (service_name) (sum_over_time(oop_red_calls_total{${srv},status_code="STATUS_CODE_ERROR"}[5m]))`, legend: '{{service_name}}', hidden: true },
          { ref: 'B', query: `sum by (service_name) (sum_over_time(oop_red_calls_total{${srv}}[5m]))`, legend: '{{service_name}}', hidden: true },
        ],
        formula: 'A / B' },
    );
  }
  if (has('oop_red_duration_milliseconds_bucket')) {
    out.push({ key: 'p95', title: 'Latency p95', source: 'metrics', viz: 'line', unit: 'ms', legend: '{{service_name}}', query: 'histogram_quantile(0.95, sum by (service_name, le, vmrange) (sum_over_time(oop_red_duration_milliseconds_bucket{span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"}[5m])))' });
  }
  if (has('system_cpu_utilization_ratio')) {
    out.push({ key: 'cpu', title: 'Host CPU', source: 'metrics', viz: 'line', unit: 'percentunit', legend: '{{host_name}}', query: '1 - avg by (host_name) (system_cpu_utilization_ratio{state="idle"})' });
  }
  if (!out.length && metrics.length) {
    const name = metrics.find((n) => /_total$/.test(n)) || metrics[0];
    const b = builderFor(name);
    out.push({ key: 'metric', title: promTitle(b), source: 'metrics', viz: 'line', legend: builderLegend(b), query: buildPromQL(b) });
  }
  if (modules.logs) {
    out.push(
      { key: 'loglevel', title: 'Logs by level', source: 'logs', viz: 'stacked', query: 'count() FROM logs BY level TIMESERIES' },
      { key: 'logerr', title: 'Errors by service', source: 'logs', viz: 'bar', query: "count() FROM logs WHERE level = 'error' BY service LIMIT 10" },
    );
  }
  if (modules.apm) out.push({ key: 'spanp95', title: 'Span latency p95 by service', source: 'spans', viz: 'line', unit: 'ms', query: "p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES" });
  if (modules.events) out.push({ key: 'events', title: 'Events by type', source: 'events', viz: 'area', query: 'count() FROM events BY type TIMESERIES' });
  return out;
}

/** Refresh choices of a dashboard (ms; 0 = off). */
export const REFRESH = [['off', 'Off', 0], ['10s', '10s', 10000], ['30s', '30s', 30000], ['1m', '1m', 60000], ['5m', '5m', 300000], ['15m', '15m', 900000], ['1h', '1h', 3600000]];
export const refreshMs = (key) => REFRESH.find(([k]) => k === key)?.[2] ?? 0;
