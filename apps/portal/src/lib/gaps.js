// Pure helpers of the modules of docs/gaps.md (templates, analytics,
// anomalies, incidents, catalog, notebooks), kept apart from React so they
// are unit-tested (gaps.test.js).

/** The value a variable takes for "All": a regex for PromQL, * for the query language. */
export const ALL = '*';

/** Escapes a value for the text it lands in: PromQL "..." or the query language '...'. */
function escapeFor(source, value) {
  if (source === 'metrics') return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"');
}

/**
 * Puts the chosen variable values in a panel query. $name and ${name} work,
 * longer names first ($service_name before $service); "All" becomes .* in
 * PromQL (use =~) and * in the query language (field = '*' keeps every row).
 * $__range is the time range, for PromQL range selectors.
 */
export function substituteVars(query = '', source = 'metrics', variables = [], values = {}, range = '1h') {
  let out = String(query);
  const names = [...variables.map((v) => v.name)].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const raw = values[name] ?? defaultValue(variables.find((v) => v.name === name));
    const val = raw === ALL ? (source === 'metrics' ? '.*' : '*') : escapeFor(source, raw ?? '');
    out = out.split(`\${${name}}`).join(val).split(`$${name}`).join(val);
  }
  return out.split('$__range').join(range);
}

/** A variable's default: its own, else All when offered, else its first value. */
export function defaultValue(v) {
  if (!v) return '';
  if (v.default) return v.default;
  if (v.include_all) return ALL;
  return v.values?.[0] ?? '';
}

/** Options of a variable: All first when offered, then the values (fetched for query variables). */
export function varOptions(v, fetched = []) {
  const vals = v.kind === 'custom' ? v.values || [] : fetched;
  const opts = vals.map((x) => [x, x]);
  return v.include_all ? [[ALL, 'All'], ...opts] : opts;
}

/** Values chosen in the URL (?var-service=checkout), like Grafana links. */
export function varsFromParams(params) {
  const out = {};
  for (const [k, v] of params.entries()) if (k.startsWith('var-')) out[k.slice(4)] = v;
  return out;
}

/** An empty variable of a kind, for the editor. */
export function newVariable(kind = 'custom') {
  return kind === 'custom'
    ? { name: '', label: '', kind: 'custom', values: [], include_all: true, default: ALL }
    : { name: '', label: '', kind: 'query', source: 'logs', query: 'count() FROM logs BY service LIMIT 100', include_all: true, default: ALL };
}

/** The JSON file of an exported dashboard, ready to download. */
export function exportFileName(title = 'dashboard') {
  return `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dashboard'}.dashboard.json`;
}

// ---- analytics -------------------------------------------------------------------

/** Bars of a funnel result: width relative to the first step. */
export function funnelBars(result) {
  const rows = result?.kind === 'funnel' ? result.rows || [] : [];
  const first = rows[0]?.count || 0;
  return rows.map((r, i) => ({
    step: r.step,
    count: r.count || 0,
    share: first > 0 ? (r.count || 0) / first : 0,
    ofFirst: r.of_first,
    ofPrev: i === 0 ? null : r.of_prev,
    dropped: i === 0 ? 0 : Math.max(0, (rows[i - 1].count || 0) - (r.count || 0)),
  }));
}

/** The funnel() query a builder state stands for (shown to the user, like the API writes it). */
export function funnelQueryText({ field, steps = [], where = '' }) {
  const parts = [field || 'user_id', ...steps.map((s, i) => `WHERE ${s.where || '...'} AS '${String(s.name || `Step ${i + 1}`).replace(/'/g, "\\'")}'`)];
  return `funnel(${parts.join(', ')}) FROM events${where.trim() ? ` WHERE ${where.trim()}` : ''}`;
}

// ---- anomalies --------------------------------------------------------------------

/** "4.2x above usual" style text for a verdict. */
export function anomalyText(v) {
  if (!v || !Number.isFinite(v.current) || !Number.isFinite(v.baseline)) return '';
  if (v.baseline === 0) return v.current > 0 ? 'from zero' : '';
  const ratio = v.current / v.baseline;
  if (ratio >= 1) return `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}x the usual`;
  return `${Math.round((1 - ratio) * 100)}% below usual`;
}

/** Series of an anomaly chart: the value and the band around the baseline. */
export function anomalySeries(row) {
  const pts = row?.points || [];
  const v = row?.verdict || {};
  const flat = (y) => pts.map(([t]) => [t, y]);
  return [
    { name: row?.label || 'value', points: pts },
    { name: 'usual high', points: Number.isFinite(v.high) ? flat(v.high) : [] },
    { name: 'usual low', points: Number.isFinite(v.low) ? flat(Math.max(0, v.low)) : [] },
  ];
}

// ---- incidents --------------------------------------------------------------------

export const SEVERITIES = [['sev1', 'SEV1 critical'], ['sev2', 'SEV2 major'], ['sev3', 'SEV3 minor'], ['sev4', 'SEV4 low']];
export const INCIDENT_STATUSES = [['investigating', 'Investigating'], ['identified', 'Identified'], ['monitoring', 'Monitoring'], ['resolved', 'Resolved']];

/** Badge class of a severity or a status. */
export function incidentKind(x) {
  return { sev1: 'error', sev2: 'error', sev3: 'warn', sev4: 'info', investigating: 'error', identified: 'warn', monitoring: 'info', resolved: 'ok' }[x] || '';
}

/** "2 h 05 min" for a number of seconds. */
export function duration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** How long an incident lasted, or has lasted until now. */
export function incidentDuration(inc, now = Date.now()) {
  const start = Date.parse(inc?.started_at);
  const end = inc?.resolved_at ? Date.parse(inc.resolved_at) : now;
  return Number.isFinite(start) ? duration((end - start) / 1000) : '—';
}

// ---- catalog -------------------------------------------------------------------------

/** Badge class of a scorecard score (0-100). */
export function scoreKind(score) {
  if (score >= 80) return 'ok';
  if (score >= 50) return 'warn';
  return 'error';
}

/** Catalog rows filtered by words over service, team, owner, tier and tags. */
export function filterCatalog(rows = [], q = '') {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter(({ entry: e }) => {
    const hay = [e.service, e.team, e.owner, e.tier, e.lifecycle, e.language, ...(e.tags || [])].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---- notebooks: a small, safe markdown ---------------------------------------------

/**
 * Markdown blocks of a text cell: headings (#, ##, ###), bullet and numbered
 * lists, fenced code, quotes and paragraphs. Rendered as React elements by
 * the page, never as HTML, so a cell cannot inject markup.
 */
export function markdownBlocks(text = '') {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push({ type: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const code = [];
      for (i += 1; i < lines.length && !/^```/.test(lines[i]); i += 1) code.push(lines[i]);
      out.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { flush(); out.push({ type: 'h', level: h[1].length, text: h[2] }); continue; }
    const li = line.match(/^\s*(?:[-*]|(\d+)[.)])\s+(.*)$/);
    if (li) {
      flush();
      const kind = li[1] ? 'ol' : 'ul';
      const last = out[out.length - 1];
      if (last?.type === kind) last.items.push(li[2]);
      else out.push({ type: kind, items: [li[2]] });
      continue;
    }
    const q = line.match(/^>\s?(.*)$/);
    if (q) { flush(); out.push({ type: 'quote', text: q[1] }); continue; }
    if (!line.trim()) { flush(); continue; }
    para.push(line.trim());
  }
  flush();
  return out;
}

/** Inline pieces of a markdown line: **bold**, *italic*, `code` and [links](https://...). */
export function markdownInline(text = '') {
  const out = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[2]) out.push({ t: 'b', v: m[2] });
    else if (m[3]) out.push({ t: 'i', v: m[3] });
    else if (m[4]) out.push({ t: 'code', v: m[4] });
    else if (/^https?:\/\//i.test(m[6])) out.push({ t: 'a', v: m[5], href: m[6] });
    else out.push({ t: 'text', v: m[0] }); // javascript:, data: and relative links stay text
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

let cellSeq = 0;
/** A new notebook cell. */
export function newCell(kind = 'markdown', source = 'logs') {
  cellSeq += 1;
  const id = `c${Date.now().toString(36)}${cellSeq}`;
  if (kind === 'markdown') return { id, kind, text: '' };
  const query = source === 'metrics' ? 'sum by (service_name) (sum_over_time(oop_red_calls_total[5m])) / 300'
    : source === 'events' ? 'count() FROM events BY type TIMESERIES' : 'count() FROM logs BY level TIMESERIES';
  return { id, kind: 'query', title: '', source, query, viz: 'line', unit: '', legend: source === 'metrics' ? '{{service_name}}' : '' };
}

/** Moves item i of a list by delta, returning a new list. */
export function move(list, i, delta) {
  const j = i + delta;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
