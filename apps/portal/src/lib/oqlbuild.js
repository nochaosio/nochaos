// The logs, spans and events query builder of the panel editor: a structure
// that becomes the simple query language (internal/oql), and the reverse for
// the queries it can show. Pure, tested in oqlbuild.test.js.
//
// builder: { source, aggs: [{fn, field, alias}], where: [{field, op, value}],
// by: [fields], timeseries: bool, step: '' | '5m', limit: '' | number }

export const OQL_AGGS = [['count', 'count'], ['sum', 'sum'], ['avg', 'avg'], ['min', 'min'], ['max', 'max'], ['uniq', 'unique'], ['p50', 'p50'], ['p90', 'p90'], ['p95', 'p95'], ['p99', 'p99']];
export const OQL_OPS = ['=', '!=', '>', '>=', '<', '<=', '~', '!~'];
export const STEPS = ['', '1m', '5m', '15m', '1h', '1d'];

/** Fields worth suggesting per source (any field of the data works too). */
export const FIELDS = {
  logs: ['service', 'level', 'message', 'env', 'trace_id', 'service.version', 'host.name'],
  spans: ['service', 'name', 'duration', 'error', 'status', 'kind', 'env', 'trace_id', 'http.route', 'http.response.status_code', 'db.system'],
  events: ['type', 'env', 'amount', 'country', 'source', 'user_id', 'user.plan'],
};

/** Values worth suggesting for well-known fields. */
export const VALUES = {
  level: ['error', 'warn', 'info', 'debug', 'fatal'],
  kind: ['server', 'client', 'internal', 'producer', 'consumer'],
  status: ['ok', 'error', 'unset'],
  error: ['true', 'false'],
};

export function newBuilder(source = 'logs') {
  return { source, aggs: [{ fn: 'count', field: '', alias: '' }], where: [], by: [], timeseries: true, step: '', limit: '' };
}

const FIELD = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;
const isNum = (v) => /^-?\d+(\.\d+)?$/.test(String(v).trim());
const lit = (v) => {
  const s = String(v ?? '').trim();
  if (isNum(s) || s === 'true' || s === 'false') return s;
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
};
const aliasText = (a) => (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(a) ? a : `"${a.replace(/"/g, '')}"`);

/** Query text of a builder ('' when it has nothing to aggregate). */
export function buildOQL(b = {}) {
  const aggs = (b.aggs || []).filter((a) => a.fn === 'count' || FIELD.test(a.field || ''));
  if (!aggs.length || !b.source) return '';
  const cols = aggs.map((a) => `${a.fn}(${a.fn === 'count' ? '' : a.field})${a.alias?.trim() ? ` AS ${aliasText(a.alias.trim())}` : ''}`);
  let q = `${cols.join(', ')} FROM ${b.source}`;
  const conds = (b.where || []).filter((w) => FIELD.test(w.field || '') && OQL_OPS.includes(w.op));
  if (conds.length) q += ` WHERE ${conds.map((w) => `${w.field} ${w.op} ${w.op === '~' || w.op === '!~' ? `'${String(w.value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : lit(w.value)}`).join(' AND ')}`;
  const by = (b.by || []).filter((f) => FIELD.test(f)).slice(0, 2);
  if (by.length) q += ` BY ${by.join(', ')}`;
  if (b.timeseries) q += ` TIMESERIES${b.step ? ` ${b.step}` : ''}`;
  else if (b.limit && Number(b.limit) > 0) q += ` LIMIT ${Math.round(Number(b.limit))}`;
  return q;
}

const KW = new Set(['select', 'from', 'where', 'and', 'by', 'facet', 'timeseries', 'limit', 'as']);

function tokens(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let v = '';
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\\' && j + 1 < s.length) { v += s[j + 1]; j += 2; continue; }
        v += s[j];
        j += 1;
      }
      if (j >= s.length) return null;
      out.push({ k: 'str', v, q: c });
      i = j + 1;
      continue;
    }
    const op = /^(>=|<=|!=|!~|=|>|<|~|\(|\)|,|;)/.exec(s.slice(i));
    if (op) { out.push({ k: 'op', v: op[1] }); i += op[1].length; continue; }
    const w = /^-?[a-zA-Z0-9_.$]+/.exec(s.slice(i));
    if (!w) return null;
    out.push({ k: KW.has(w[0].toLowerCase()) ? 'kw' : 'id', v: w[0] });
    i += w[0].length;
  }
  return out;
}

/** The builder of a query it can show, or null (the editor stays in Code). */
export function parseOQL(query = '') {
  const t = tokens(String(query).trim());
  if (!t || !t.length) return null;
  let i = 0;
  const peek = () => t[i];
  const kw = (w) => peek()?.k === 'kw' && peek().v.toLowerCase() === w;
  const op = (o) => peek()?.k === 'op' && peek().v === o;
  if (kw('select')) i += 1;
  const aggs = [];
  for (;;) {
    const fn = peek();
    if (!fn || fn.k !== 'id' || !OQL_AGGS.some(([f]) => f === fn.v.toLowerCase())) return null;
    i += 1;
    if (!op('(')) return null;
    i += 1;
    let field = '';
    if (peek()?.k === 'id') { field = peek().v; i += 1; }
    if (!op(')')) return null;
    i += 1;
    if ((fn.v.toLowerCase() === 'count') !== (field === '')) return null;
    let alias = '';
    if (kw('as')) {
      i += 1;
      const a = peek();
      if (!a || (a.k !== 'id' && a.k !== 'str')) return null;
      alias = a.v;
      i += 1;
    }
    aggs.push({ fn: fn.v.toLowerCase(), field, alias });
    if (op(',')) { i += 1; continue; }
    break;
  }
  if (!kw('from')) return null;
  i += 1;
  const src = peek()?.v?.toLowerCase();
  if (!['logs', 'spans', 'events'].includes(src)) return null;
  i += 1;
  const b = { source: src, aggs, where: [], by: [], timeseries: false, step: '', limit: '' };
  if (kw('where')) {
    i += 1;
    for (;;) {
      const f = peek();
      const o = t[i + 1];
      const v = t[i + 2];
      if (!f || f.k !== 'id' || !o || o.k !== 'op' || !OQL_OPS.includes(o.v) || !v || (v.k !== 'str' && v.k !== 'id')) return null;
      b.where.push({ field: f.v, op: o.v, value: v.v });
      i += 3;
      if (kw('and')) { i += 1; continue; }
      break;
    }
  }
  if (kw('by') || kw('facet')) {
    i += 1;
    for (;;) {
      if (peek()?.k !== 'id') return null;
      b.by.push(peek().v);
      i += 1;
      if (op(',')) { i += 1; continue; }
      break;
    }
  }
  if (kw('timeseries')) {
    i += 1;
    b.timeseries = true;
    if (peek()?.k === 'id' && /^\d+[mhd]$/.test(peek().v)) { b.step = peek().v; i += 1; }
  }
  if (kw('limit')) {
    i += 1;
    if (peek()?.k !== 'id' || !/^\d+$/.test(peek().v)) return null;
    b.limit = peek().v;
    i += 1;
  }
  if (op(';')) i += 1;
  return i === t.length ? b : null;
}

/** A short title from a builder: "Count of logs by service". */
export function oqlTitle(b) {
  if (!b?.aggs?.length) return '';
  const a = b.aggs[0];
  const what = a.alias || (a.fn === 'count' ? `${b.source[0].toUpperCase()}${b.source.slice(1)}` : `${a.fn} ${a.field}`);
  const cond = b.where?.length === 1 && ['=', '~'].includes(b.where[0].op) ? ` (${b.where[0].field} ${b.where[0].op === '=' ? 'is' : 'contains'} ${b.where[0].value})` : '';
  return `${what[0].toUpperCase()}${what.slice(1)}${cond}${b.by?.length ? ` by ${b.by.join(', ')}` : ''}`;
}
