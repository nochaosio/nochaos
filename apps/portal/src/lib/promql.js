// The metrics query builder of the panel editor: a small structure that
// becomes PromQL, and the reverse for the queries it wrote, so a person can
// switch between Builder and Code. Pure, tested in promql.test.js.
//
// builder: { metric, filters: [{label, op: = != =~ !~, value}], fn: '' | rate |
// increase | sum_over_time | avg_over_time | max_over_time, window: '5m',
// agg: '' | sum | avg | max | min | count | p50 | p90 | p95 | p99, by: [labels] }

export const AGGS = [['sum', 'Sum'], ['avg', 'Average'], ['max', 'Max'], ['min', 'Min'], ['count', 'Count'], ['p50', 'p50'], ['p90', 'p90'], ['p95', 'p95'], ['p99', 'p99'], ['', 'None (raw series)']];
export const FUNCS = [['', 'None'], ['rate', 'Rate (per second)'], ['increase', 'Increase'], ['sum_over_time', 'Sum over time'], ['avg_over_time', 'Average over time'], ['max_over_time', 'Max over time']];
export const WINDOWS = ['1m', '5m', '15m', '1h', '$__range'];
export const OPS = ['=', '!=', '=~', '!~'];

const QUANTILE = { p50: '0.5', p90: '0.9', p95: '0.95', p99: '0.99' };
const IDENT = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Whether a metric name looks like a counter (rate it) or a histogram. */
export function metricKind(name = '') {
  if (/_bucket$/.test(name)) return 'histogram';
  if (/(_total|_count|_sum)$/.test(name)) return 'counter';
  return 'gauge';
}

/** A fresh builder for a metric, with the function its kind wants. */
export function builderFor(metric = '') {
  const kind = metricKind(metric);
  return { metric, filters: [], fn: kind === 'gauge' ? '' : 'rate', window: '5m', agg: kind === 'histogram' ? 'p95' : 'sum', by: [] };
}

const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The selector: metric{label="v", ...}. */
export function selector(b) {
  const parts = (b.filters || []).filter((f) => f.label && LABEL.test(f.label) && OPS.includes(f.op || '=')).map((f) => `${f.label}${f.op || '='}${quote(f.value ?? '')}`);
  return `${b.metric}${parts.length ? `{${parts.join(', ')}}` : ''}`;
}

/** PromQL of a builder ('' while no metric is picked). */
export function buildPromQL(b = {}) {
  if (!b.metric || !IDENT.test(b.metric)) return '';
  const by = (b.by || []).filter((l) => LABEL.test(l));
  let inner = selector(b);
  if (b.fn) inner = `${b.fn}(${inner}[${b.window || '5m'}])`;
  const q = QUANTILE[b.agg];
  if (q) {
    // Histograms: the quantile over the buckets (le), VictoriaMetrics' vmrange too.
    const keep = [...by, 'le', 'vmrange'];
    if (!b.fn) inner = `rate(${inner}[${b.window || '5m'}])`;
    return `histogram_quantile(${q}, sum by (${keep.join(', ')}) (${inner}))`;
  }
  if (!b.agg) return inner;
  return by.length ? `${b.agg} by (${by.join(', ')}) (${inner})` : `${b.agg}(${inner})`;
}

/** The legend a builder suggests: {{label}} for each by label. */
export function builderLegend(b = {}) {
  return (b.by || []).map((l) => `{{${l}}}`).join(' ');
}

function parseSelector(text) {
  const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\s*(?:\{(.*)\})?$/s.exec(text.trim());
  if (!m) return null;
  const filters = [];
  if (m[2] && m[2].trim()) {
    const re = /\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*(=~|!~|!=|=)\s*"((?:[^"\\]|\\.)*)"\s*(,|$)/gy;
    let pos = 0;
    const body = m[2];
    while (pos < body.length) {
      re.lastIndex = pos;
      const f = re.exec(body);
      if (!f) return null;
      filters.push({ label: f[1], op: f[2], value: f[3].replace(/\\(.)/g, '$1') });
      pos = re.lastIndex;
      if (!f[4]) break;
    }
    if (pos < body.trim().length) return null;
  }
  return { metric: m[1], filters };
}

function parseInner(text) {
  const t = text.trim();
  const fm = /^(rate|increase|sum_over_time|avg_over_time|max_over_time)\((.*)\[([^\]]+)\]\)$/s.exec(t);
  if (fm) {
    const sel = parseSelector(fm[2]);
    return sel && { ...sel, fn: fm[1], window: fm[3] };
  }
  const sel = parseSelector(t);
  return sel && { ...sel, fn: '', window: '5m' };
}

const splitBy = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** The builder of a query it can show, or null (then the editor stays in Code). */
export function parsePromQL(query = '') {
  const q = query.trim();
  if (!q) return null;
  const hq = /^histogram_quantile\(\s*(0\.5|0\.9|0\.95|0\.99)\s*,\s*sum by \(([^)]*)\)\s*\((.*)\)\s*\)$/s.exec(q);
  if (hq) {
    const agg = Object.entries(QUANTILE).find(([, v]) => v === hq[1])[0];
    const inner = parseInner(hq[3]);
    if (!inner || !inner.fn) return null;
    const by = splitBy(hq[2]).filter((l) => l !== 'le' && l !== 'vmrange');
    return { ...inner, agg, by };
  }
  const ag = /^(sum|avg|max|min|count)\s*(?:by\s*\(([^)]*)\)\s*)?\((.*)\)$/s.exec(q);
  if (ag) {
    const inner = parseInner(ag[3]);
    return inner && { ...inner, agg: ag[1], by: ag[2] ? splitBy(ag[2]) : [] };
  }
  const inner = parseInner(q);
  return inner && { ...inner, agg: '', by: [] };
}

/** A short title from a builder: "p95 of http_server_duration by service". */
export function promTitle(b) {
  if (!b?.metric) return '';
  const name = b.metric.replace(/_(total|count|sum|bucket)$/, '').replace(/_/g, ' ');
  const what = b.agg && QUANTILE[b.agg] ? `${b.agg} ${name}` : b.fn === 'rate' ? `${name} per second` : name;
  return `${what[0].toUpperCase()}${what.slice(1)}${b.by?.length ? ` by ${b.by.join(', ')}` : ''}`;
}
