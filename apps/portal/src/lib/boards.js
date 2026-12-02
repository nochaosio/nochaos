// Native dashboards (pages/Dashboards.jsx): pure helpers kept apart from
// React so they are unit-tested. Panels read metrics with PromQL and logs,
// spans or business events with the simple query language of the API
// (apps/services/internal/oql, POST /api/query/oql); text panels hold markdown.

export const SOURCES = [
  ['metrics', 'Metrics (PromQL)'],
  ['logs', 'Logs'],
  ['spans', 'Spans'],
  ['events', 'Events'],
  ['text', 'Text'],
];

export const VIZ = [
  ['line', 'Line'],
  ['area', 'Area (stacked)'],
  ['stacked', 'Bars over time'],
  ['bar', 'Bars (ranking)'],
  ['number', 'Number'],
  ['gauge', 'Gauge'],
  ['pie', 'Pie'],
  ['table', 'Table'],
  ['list', 'List of rows'],
];

export const WIDTHS = [['3', 'Third'], ['1', 'Half'], ['2', 'Full']];

export const THRESHOLD_COLORS = [['ok', 'Green'], ['warn', 'Yellow'], ['crit', 'Red']];
const COLOR_VAR = { ok: '--ok', warn: '--warn', crit: '--error' };

/** CSS variable of the threshold reached by v (thresholds sorted ascending), or null. */
export function thresholdColor(v, thresholds = []) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  let hit = null;
  for (const t of [...thresholds].sort((a, b) => a.value - b.value)) if (v >= t.value) hit = t;
  return hit ? COLOR_VAR[hit.color] || null : null;
}

/** Threshold lines for the chart: [{ value, color: css var }]. */
export function thresholdLines(thresholds = []) {
  return thresholds.filter((t) => Number.isFinite(t.value) && COLOR_VAR[t.color]).map((t) => ({ value: t.value, color: COLOR_VAR[t.color] }));
}

/** Share of a gauge: v between min (default 0) and max (default 100, or 1 for percentunit). */
export function gaugeShare(v, min, max, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : unit === 'percentunit' ? 1 : 100;
  if (hi <= lo) return null;
  return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}

/**
 * Slices of a pie from a table result (first label column against the first
 * number): at most 8 named slices, the rest summed as "Other".
 */
export function pieSlices(table, max = 8) {
  const bars = barsOf(table);
  if (!bars) return null;
  const pos = bars.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
  const head = pos.slice(0, max);
  const rest = pos.slice(max).reduce((n, b) => n + b.value, 0);
  if (rest > 0) head.push({ name: 'Other', value: rest });
  const total = head.reduce((n, b) => n + b.value, 0);
  return head.map((b) => ({ name: b.name, value: b.value, share: total > 0 ? b.value / total : 0 }));
}

/** SVG path of a pie slice from angle a0 to a1 (radians, 0 = top) on a circle of radius r at (r, r). */
export function arcPath(a0, a1, r) {
  if (a1 - a0 >= Math.PI * 2 - 1e-9) return `M ${r} 0 A ${r} ${r} 0 1 1 ${r - 0.001} 0 Z`;
  const p = (a) => [r + r * Math.sin(a), r - r * Math.cos(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M ${r} ${r} L ${x0.toFixed(3)} ${y0.toFixed(3)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(3)} ${y1.toFixed(3)} Z`;
}

export const UNITS = [
  ['', 'Plain number'],
  ['short', 'Short (1.2k)'],
  ['percentunit', 'Percent (0-1)'],
  ['percent', 'Percent (0-100)'],
  ['ms', 'Milliseconds'],
  ['s', 'Seconds'],
  ['bytes', 'Bytes'],
  ['reqps', 'Requests per second'],
  ['currency', 'Money'],
];

/** Ready-made queries per source, shown as one-click examples in the editor. */
export const EXAMPLES = {
  metrics: [
    ['Requests per second by service', 'sum by (service_name) (sum_over_time(oop_red_calls_total{span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"}[5m])) / 300', '{{service_name}}'],
    ['Latency p95 by service', 'histogram_quantile(0.95, sum by (service_name, le, vmrange) (sum_over_time(oop_red_duration_milliseconds_bucket{span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"}[5m])))', '{{service_name}}'],
    ['Host CPU', '1 - avg by (host_name) (system_cpu_utilization_ratio{state="idle"})', '{{host_name}}'],
  ],
  logs: [
    ['Logs by level over time', 'count() FROM logs BY level TIMESERIES'],
    ['Errors by service', "count() FROM logs WHERE level = 'error' BY service LIMIT 10"],
    ['Timeouts over time', "count() FROM logs WHERE message ~ 'timeout' BY service TIMESERIES"],
    ['Services logging', 'uniq(service) FROM logs'],
    ['Latest errors', "service, level, message FROM logs WHERE level = 'error' LIMIT 50", 'list'],
  ],
  spans: [
    ['Throughput by service', 'rate(count(), 1 minute) AS "spans per minute" FROM spans BY service TIMESERIES'],
    ['Latency p95 by operation', "p95(duration) AS p95_ms FROM spans WHERE kind = 'server' BY service, name LIMIT 20"],
    ['Errors by service', 'count() AS errors FROM spans WHERE error = true BY service LIMIT 10'],
    ['Slowest spans', 'service, name, duration, trace_id FROM spans WHERE duration > 1000 LIMIT 50', 'list'],
  ],
  events: [
    ['Events by type over time', 'count() FROM events BY type TIMESERIES'],
    ['Revenue by country', "sum(amount) AS revenue, count() AS orders FROM events WHERE type = 'checkout.completed' BY country LIMIT 10"],
    ['Order value p95', "p95(amount) FROM events WHERE type = 'checkout.completed' TIMESERIES"],
    ['Failed payments', "count() FROM events WHERE type = 'payment.failed'"],
    ['Average ticket by country', "sum(amount) / count() AS ticket FROM events WHERE type = 'checkout.completed' BY country LIMIT 10"],
  ],
  text: [['Notes', '']],
};

/** One-click examples of the analytics module (events and logs). */
export const ADVANCED_EXAMPLES = {
  spans: [['Error rate by service', 'percentage(count(), WHERE error = true) AS "error %" FROM spans BY service LIMIT 10']],
  logs: [['Error share by service', "percentage(count(), WHERE level = 'error') AS errors FROM logs BY service LIMIT 10"]],
  events: [
    ['Purchase funnel', "funnel(user_id, WHERE type = 'page.view' AS 'Visited', WHERE type = 'cart.add' AS 'Cart', WHERE type = 'checkout.completed' AS 'Bought') FROM events", 'funnel'],
    ['Orders against yesterday', "count() FROM events WHERE type = 'checkout.completed' TIMESERIES COMPARE WITH 1 day AGO"],
  ],
};

/** The language reference shown next to the editor for logs and events. */
export const OQL_HELP = `aggregation(s) FROM logs|spans|events [WHERE ...] [BY field, field] [TIMESERIES [5m]] [LIMIT n]
field, field FROM logs|spans|events [WHERE ...] [LIMIT n]        (a list of rows, newest first; * = default columns)

Aggregations   count()  sum(f)  avg(f)  min(f)  max(f)  uniq(f)  p50(f) p90(f) p95(f) p99(f)   ... AS name
Math           sum(amount) / count() AS ticket     100 * count() / uniq(user_id)     + - * / ( )
Rate           rate(count(), 1 minute)   (per second, minute, hour or day over each bucket)
Conditions     = != > >= < <=   ~ 'contains'   !~ 'not contains'   IN ('a','b')   NOT IN (...)
Combine        AND  OR  NOT  ( )
Logs fields    service  level  message  env  and any field of the log (service.version, trace_id...)
Span fields    service  name  duration (ms)  error (true/false)  status  kind ('server', 'client'...)  env
               trace_id  any span attribute (http.route, db.system...)  resource.<key> for resource attributes
Event fields   type  env  and any field of the event body (amount, country, user.plan...)

count() FROM logs WHERE level = 'error' BY service TIMESERIES
p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES
sum(amount) FROM events WHERE type = 'checkout.completed' BY country LIMIT 10`;

/** Functions of the analytics module, shown when it is on. */
export const OQL_ADVANCED = `Analytics (funnels and comparisons)
percentage(count(), WHERE level = 'error') FROM logs BY service
filter(sum(amount), WHERE source = 'mobile') AS mobile FROM events
count() FROM events WHERE type = 'checkout.completed' TIMESERIES COMPARE WITH 1 day AGO
funnel(user_id, WHERE type = 'page.view' AS 'Visit', WHERE type = 'checkout.completed' AS 'Buy') FROM events   (Funnel visualization)`;

/** Visualizations offered in the panel editor: the funnel needs the analytics module. */
export function vizFor(analyticsOn) {
  return analyticsOn ? [...VIZ, ['funnel', 'Funnel']] : VIZ;
}

let seq = 0;
/** A new panel of a source with a working example query. */
export function newPanel(source = 'metrics') {
  const [, query, legend] = EXAMPLES[source]?.[0] || [];
  seq += 1;
  const text = source === 'text';
  return {
    id: `n${Date.now().toString(36)}${seq}`, title: '', source, query: query || '', viz: text ? 'text' : 'line', width: 1, unit: '',
    legend: source === 'metrics' ? legend || '' : '', text: text ? '## Notes\nWhat this dashboard is for, who owns it, and the runbook link.' : '',
  };
}

/** Whether an OQL query lists rows (fields instead of aggregations). */
export function isRowsQuery(query = '') {
  const head = String(query).trim().replace(/^select\s+/i, '').split(/\bfrom\b/i)[0].trim();
  if (!head) return false;
  if (head === '*') return true;
  return !/\(/.test(head) && !/^\d/.test(head);
}

/** Dashboards whose title, description or tags contain every word of q. */
export function filterBoards(list = [], q = '') {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return list;
  return list.filter((d) => {
    const hay = [d.title, d.description, ...(d.tags || []), ...(d.sources || [])].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Whether the query reads a time series (TIMESERIES clause). */
export function isTimeseriesQuery(query = '') {
  return /\btimeseries\b/i.test(query);
}

/** The value a number panel shows: first aggregation of the first row, or the last point. */
export function numberOf(result) {
  if (!result) return null;
  if (result.kind === 'table') {
    const col = (result.columns || []).find((c) => c.numeric);
    const v = result.rows?.[0]?.[col ? col.key : 'a0'];
    return typeof v === 'number' ? v : null;
  }
  const pts = result.series?.[0]?.points || [];
  for (let i = pts.length - 1; i >= 0; i -= 1) if (Number.isFinite(pts[i][1])) return pts[i][1];
  return null;
}

/** Table rows of a PromQL instant vector: one column per label, then the value. */
export function promTable(result = [], legendFormat = '') {
  const labels = [...new Set(result.flatMap((r) => Object.keys(r.metric || {})))].filter((k) => k !== '__name__').sort();
  const used = legendFormat ? labels.filter((l) => legendFormat.includes(`{{${l}}}`)) : labels;
  const columns = [...(used.length ? used : labels).map((l) => ({ key: l, label: l })), { key: 'value', label: 'value', numeric: true }];
  const rows = result.map((r) => {
    const v = Number(r.value?.[1] ?? r.values?.at(-1)?.[1]);
    return { ...Object.fromEntries(columns.slice(0, -1).map((c) => [c.key, r.metric?.[c.key] ?? ''])), value: Number.isFinite(v) ? v : null };
  }).sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return { columns, rows };
}

/**
 * Bars of a table result (first label column against the first number), for
 * the bar visualization of grouped queries; null when the result has no
 * label column to name the bars.
 */
export function barsOf(table) {
  const label = table?.columns?.find((c) => !c.numeric);
  const value = table?.columns?.find((c) => c.numeric);
  if (!label || !value) return null;
  const rows = (table.rows || []).filter((r) => typeof r[value.key] === 'number').slice(0, 20);
  const max = Math.max(0, ...rows.map((r) => r[value.key]));
  return rows.map((r) => ({ name: String(r[label.key] ?? ''), value: r[value.key], share: max > 0 ? r[value.key] / max : 0 }));
}

/** Money as most accounts use it; other units go to formatUnit. */
export function formatMoney(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Moves the panel at index i by delta (-1 up, +1 down) and returns a new list. */
export function movePanel(panels, i, delta) {
  const j = i + delta;
  if (j < 0 || j >= panels.length) return panels;
  const out = [...panels];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Tags typed as "a, b c" to a clean list (what the API keeps too). */
export function parseTags(text = '') {
  return [...new Set(String(text).split(/[,\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 10);
}
