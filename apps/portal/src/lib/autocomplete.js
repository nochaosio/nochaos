// Query autocomplete for the log and metrics explorers: what is being typed
// at the cursor (a field, a value of a field, a metric, a label, a label
// value or a function) and how picking a suggestion rewrites the text.
// Pure functions; the explorers fetch the candidate lists.

export const LOGS_KEYWORDS = ['AND', 'OR', 'NOT', '_time:5m', '_time:1h', '_msg:', 'error', '| stats count() by (service.name)', '| sort by (_time desc)', '| limit 100', '| fields _time, _msg'];
export const PROM_FUNCTIONS = [
  'rate(', 'irate(', 'increase(', 'sum(', 'sum by () (', 'avg(', 'avg by () (', 'max(', 'min(', 'count(', 'topk(5, ', 'bottomk(5, ',
  'histogram_quantile(0.95, ', 'sum by (le) (', 'quantile_over_time(0.95, ', 'avg_over_time(', 'max_over_time(', 'delta(', 'deriv(', 'abs(', 'round(', 'clamp_min(', 'label_replace(', 'absent(',
];
export const PROM_KEYWORDS = ['by', 'without', 'offset', 'on', 'ignoring', 'group_left', 'group_right', 'and', 'or', 'unless'];
export const RANGE_WINDOWS = ['[1m]', '[5m]', '[15m]', '[1h]'];

/** The word being typed just before pos: letters, digits, _ . : - */
function wordBefore(text, pos, re = /[A-Za-z0-9_.:-]/) {
  let i = pos;
  while (i > 0 && re.test(text[i - 1])) i--;
  return { start: i, word: text.slice(i, pos) };
}

/**
 * LogsQL context at the cursor:
 *   field:="val|  or field:val|  -> { kind: 'value', field, start, prefix, quoted }
 *   anything else                -> { kind: 'field', start, prefix }
 */
export function logsContext(text, pos) {
  const before = text.slice(0, pos);
  const quoted = /([A-Za-z0-9_.-]+):=?"([^"]*)$/.exec(before);
  if (quoted) return { kind: 'value', field: quoted[1], prefix: quoted[2], start: pos - quoted[2].length, quoted: true };
  const bare = /([A-Za-z0-9_.-]+):=?([A-Za-z0-9_.-]*)$/.exec(before);
  if (bare && !/^_time$/.test(bare[1])) {
    return { kind: 'value', field: bare[1], prefix: bare[2], start: pos - bare[2].length, quoted: false, needsQuote: true, eq: before.endsWith(':') };
  }
  const { start, word } = wordBefore(text, pos, /[A-Za-z0-9_.-]/);
  return { kind: 'field', prefix: word, start };
}

/** Name of the metric a `{` at index brace belongs to (the identifier before it). */
function metricBefore(text, brace) {
  const m = /([A-Za-z_:][A-Za-z0-9_:]*)\s*$/.exec(text.slice(0, brace));
  return m ? m[1] : '';
}

/**
 * PromQL context at the cursor:
 *   inside {…} after label="  -> { kind: 'labelValue', metric, label, prefix, start }
 *   inside {…} elsewhere      -> { kind: 'label', metric, prefix, start }
 *   inside by (…) / without   -> { kind: 'label', metric: '', prefix, start }
 *   otherwise                 -> { kind: 'metric', prefix, start } (metrics and functions)
 */
export function promContext(text, pos) {
  const before = text.slice(0, pos);
  const open = before.lastIndexOf('{');
  const close = before.lastIndexOf('}');
  if (open > close) {
    const metric = metricBefore(text, open);
    const val = /([A-Za-z_][A-Za-z0-9_]*)\s*(=~|!~|!=|=)\s*"([^"]*)$/.exec(before);
    if (val) { // a label then an operator then an open quote, right at the cursor
      return { kind: 'labelValue', metric, label: val[1], prefix: val[3], start: pos - val[3].length };
    }
    const { start, word } = wordBefore(text, pos, /[A-Za-z0-9_]/);
    return { kind: 'label', metric, prefix: word, start };
  }
  const grouping = /\b(by|without)\s*\(([^)]*)$/.exec(before);
  if (grouping) {
    const { start, word } = wordBefore(text, pos, /[A-Za-z0-9_]/);
    return { kind: 'label', metric: '', prefix: word, start, grouping: true };
  }
  const { start, word } = wordBefore(text, pos, /[A-Za-z0-9_:]/);
  return { kind: 'metric', prefix: word, start };
}

/** Candidates ranked: prefix matches first, then substring matches, at most limit. */
export function rank(list, prefix, limit = 12) {
  const p = String(prefix || '').toLowerCase();
  const seen = new Set();
  const starts = [];
  const contains = [];
  for (const raw of list) {
    const s = String(raw);
    if (seen.has(s)) continue;
    seen.add(s);
    const l = s.toLowerCase();
    if (!p || l.startsWith(p)) starts.push(s);
    else if (l.includes(p)) contains.push(s);
  }
  return [...starts, ...contains].filter((s) => s.toLowerCase() !== p).slice(0, limit);
}

/**
 * Text and cursor after picking item for ctx. Values are quoted for LogsQL
 * (field:="value") and PromQL label values; a field gets ":=" after it.
 */
export function applyPick(text, pos, ctx, item, lang) {
  let insert = item;
  if (lang === 'logs') {
    if (ctx.kind === 'value') {
      const esc = item.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      if (ctx.quoted) {
        const after = text.slice(pos);
        const close = after.startsWith('"') ? '' : '"';
        insert = `${esc}${close}`;
        const out = text.slice(0, ctx.start) + insert + after;
        return { text: out, pos: ctx.start + insert.length + (close ? 0 : 1) };
      }
      // field: or field:= then a bare word: rewrite to field:="value"
      const head = text.slice(0, ctx.start).replace(/:=?$/, ':=');
      insert = `"${esc}"`;
      const out = head + insert + text.slice(pos);
      return { text: out, pos: head.length + insert.length };
    }
    if (ctx.kind === 'field' && !/^[A-Z|_]/.test(item) && !item.includes(' ')) insert = `${item}:="`;
  } else if (lang === 'prom') {
    if (ctx.kind === 'labelValue') {
      const after = text.slice(pos);
      insert = `${item.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}${after.startsWith('"') ? '' : '"'}`;
      const out = text.slice(0, ctx.start) + insert + after;
      return { text: out, pos: ctx.start + insert.length + (after.startsWith('"') ? 1 : 0) };
    }
    if (ctx.kind === 'label' && !ctx.grouping) insert = `${item}="`;
  }
  const out = text.slice(0, ctx.start) + insert + text.slice(pos);
  return { text: out, pos: ctx.start + insert.length };
}

/** Height for an auto-growing box: the content, between min and max pixels. */
export const growTo = (scrollHeight, min = 34, max = 200) => Math.min(max, Math.max(min, scrollHeight));

/**
 * What Enter does while the suggestion list is open. In a query language
 * (LogsQL, PromQL) it picks the highlighted suggestion, like an editor. In a
 * free-text search box it runs the search as typed, unless the person moved
 * through the list with the arrows: typing a whole term and pressing Enter
 * must search for it, not swap it for the first suggestion.
 */
export const enterPicks = (lang, moved) => lang !== 'text' || !!moved;

/**
 * Free-text search (Events): the word under the cursor is what gets
 * completed. Words are split on spaces; quotes are left alone.
 */
export function textContext(text, pos) {
  const before = String(text).slice(0, pos);
  const m = before.match(/[^\s"]*$/);
  const prefix = m ? m[0] : '';
  return { kind: 'term', prefix, start: pos - prefix.length };
}

/**
 * Words worth suggesting for an event search, most frequent first: the
 * facet values (types, sources, statuses, environments) and the words and
 * attribute values of a sample of events (order ids, countries, teams).
 */
export function eventTerms(events = [], facets = {}) {
  const n = new Map();
  const add = (v, w = 1) => {
    const s = String(v ?? '').trim();
    if (s.length < 2 || s.length > 60 || /^\d+(\.\d+)?$/.test(s)) return;
    n.set(s, (n.get(s) || 0) + w);
  };
  for (const k of ['type', 'source', 'status', 'env']) for (const f of facets?.[k] || []) add(f.value, 1000 + (f.n || 0));
  const walk = (v) => {
    if (v == null) return;
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object') Object.values(v).forEach(walk);
    else if (typeof v === 'string' && !/\s/.test(v)) add(v); // sentences (titles) come in word by word
  };
  for (const e of events) {
    for (const w of String(e.title || '').split(/\s+/)) add(w.replace(/[.,;:!?)]+$/, '').replace(/^[(]+/, ''));
    try { walk(JSON.parse(e.body || '{}')); } catch { /* body is not JSON */ }
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
}
