// Pure helpers of the Log patterns pages (Logs -> Log patterns).

/** Severity buckets the log-patterns job uses, most severe first, with their color variable. */
export const SEVERITIES = [
  { id: 'error', label: 'Error', color: 'var(--error)' },
  { id: 'warn', label: 'Warn', color: 'var(--warn)' },
  { id: 'info', label: 'Info', color: 'var(--info)' },
  { id: 'debug', label: 'Debug', color: 'var(--text-3)' },
  { id: 'unset', label: 'Unset', color: 'var(--border-strong)' },
];

export const SORTS = [
  ['count', 'Most frequent'],
  ['bytes', 'Most bytes'],
  ['new', 'Newest first'],
  ['surge', 'Surging first'],
];

export function severityMeta(id) {
  return SEVERITIES.find((s) => s.id === id) || SEVERITIES[SEVERITIES.length - 1];
}

/** What each placeholder of the masker stands for (tooltips). */
export const PLACEHOLDERS = {
  '*': 'Variable part (differs between lines)',
  num: 'Number',
  ip: 'IP address (IPv4 or IPv6)',
  email: 'Email address (masked)',
  uuid: 'UUID',
  hex: 'Hex id',
  ts: 'Timestamp',
  str: 'Quoted string (masked)',
  val: 'URL query value (masked)',
  id: 'Document number (CPF/CNPJ, masked)',
  card: 'Card-like number (masked)',
  array: 'Array body',
  bytes: 'Binary body',
};

/**
 * Splits a template into literal text and placeholders, so the UI can render
 * wildcards and masked values as chips: "GET <*> in <num> ms" ->
 * [{lit "GET "}, {ph "*"}, {lit " in "}, {ph "num"}, {lit " ms"}].
 * Only known placeholder names are chips; anything else stays text.
 */
export function templateParts(template) {
  const out = [];
  const s = String(template ?? '');
  const re = /<(\*|[a-z]+)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (!(m[1] in PLACEHOLDERS)) continue;
    if (m.index > last) out.push({ kind: 'lit', text: s.slice(last, m.index) });
    out.push({ kind: m[1] === '*' ? 'wild' : 'ph', name: m[1], text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ kind: 'lit', text: s.slice(last) });
  return out;
}

/** Literal words of a template worth searching for: no placeholders, at least 3 characters, longest first. */
export function literalWords(template, max = 3) {
  const words = String(template ?? '')
    .split(/\s+/)
    .filter((w) => !w.includes('<') && !w.includes('>') && !w.includes('"'))
    .map((w) => w.replace(/^[^\w/]+|[^\w/]+$/g, ''))
    .filter((w) => w.length >= 3);
  const unique = [...new Set(words)];
  // Stable: longest first, then by position in the template.
  return unique
    .map((w, i) => [w, i])
    .sort((a, b) => b[0].length - a[0].length || a[1] - b[1])
    .slice(0, max)
    .map(([w]) => w);
}

const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** LogsQL for the Log explorer: the pattern's service and its fixed words. */
export function explorerQuery(p) {
  const parts = [`service.name:=${quote(p.service)}`];
  for (const w of literalWords(p.template)) parts.push(quote(w));
  return parts.join(' AND ');
}

/** Link to the Log explorer (/logs) for a pattern, keeping range and the pattern's environment. */
export function explorerLink(p, range) {
  const q = new URLSearchParams({ q: explorerQuery(p) });
  if (p.environment) q.set('env', p.environment);
  if (range && range !== '1h') q.set('range', range);
  return `/logs?${q}`;
}

/** Badges of a pattern row: NEW while the job flags it, SURGE when it surged in the range. */
export function patternBadges(p) {
  const out = [];
  if (p.is_new) out.push({ id: 'new', label: 'NEW', kind: 'info', title: 'First seen after the service\'s learning period' });
  if (p.surging) out.push({ id: 'surge', label: 'SURGE', kind: 'warn', title: 'Its share of the service\'s logs jumped above its own baseline in this range' });
  return out;
}

const pctText = (r) => (Number.isFinite(r) ? `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%` : '—');

/** One line describing an event for the timeline. */
export function eventText(e) {
  const d = e?.detail || {};
  if (e?.kind === 'new') return 'New pattern: first seen after the service\'s learning period';
  if (e?.kind === 'surge') {
    const parts = [`${d.count ?? '?'} lines in one minute`, `${pctText(d.share)} of the service's logs`];
    if (Number.isFinite(d.baseline_share)) parts.push(`baseline ${pctText(d.baseline_share)}`);
    if (Number.isFinite(d.ratio)) parts.push(`${d.ratio.toFixed(1)}×`);
    return `Surge: ${parts.join(', ')}`;
  }
  return String(e?.kind ?? '');
}

/** Detail series [[t, count, bytes]] to TimeChart points. */
export function seriesPoints(series, index) {
  return (series || []).map((r) => [r[0], r[index]]);
}

/** Share of the maximum, for the inline bars (0..100). */
export function barWidth(value, max) {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(100, (value / max) * 100);
}
