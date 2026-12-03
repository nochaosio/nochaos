// Synthetic probes: labels, defaults and the pure logic behind the probe
// pages (status, strips, uptime colors, module forms). No React here, so it
// is easy to test.

export const PROBERS = [
  ['http', 'HTTP'],
  ['tcp', 'TCP'],
  ['icmp', 'ICMP (ping)'],
  ['dns', 'DNS'],
];

export const PROBER_LABEL = Object.fromEntries(PROBERS);

/** What a target looks like for each prober (placeholder and hint). */
export const TARGET_HINT = {
  http: ['https://api.example.com/health', 'An http:// or https:// URL. Without a scheme, https:// is used.'],
  tcp: ['db.example.com:5432', 'host:port. With a TLS module, the certificate expiry is tracked too.'],
  icmp: ['example.com', 'A host name or an IP address.'],
  dns: ['example.com', 'The name to resolve. The module sets the record type and the DNS server.'],
};

export const INTERVALS = [
  [30, '30 s'], [60, '1 min'], [120, '2 min'], [300, '5 min'], [600, '10 min'], [900, '15 min'], [1800, '30 min'], [3600, '1 h'],
];

export const TIMEOUTS = [[2, '2 s'], [5, '5 s'], [10, '10 s'], [15, '15 s'], [30, '30 s'], [60, '60 s']];

export const RANGES = [['1h', '1 hour'], ['6h', '6 hours'], ['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days']];

/** Intervals the account allows (the API refuses shorter ones). */
export function allowedIntervals(minInterval = 60) {
  return INTERVALS.filter(([v]) => v >= minInterval);
}

/** Whether the account has used all its probes. max_probes 0 means no limit (community). */
export function probesAtLimit(limits, used) {
  return !!limits && limits.max_probes > 0 && used >= limits.max_probes;
}

/** Interval as text: "30 s", "5 min", "1 h". */
export function every(s) {
  const known = INTERVALS.find(([v]) => v === s);
  if (known) return known[1];
  if (s % 3600 === 0) return `${s / 3600} h`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${s} s`;
}

/**
 * The state of a probe: up, down, degraded (passing, but failed one of its
 * recent checks), pending (enabled, never ran) or paused.
 */
export function probeState(p) {
  if (!p.enabled) return 'paused';
  if (p.last_success == null) return 'pending';
  if (!p.last_success) return 'down';
  const recent = p.summary?.recent || [];
  if (recent.slice(-10).some((t) => !t.success)) return 'degraded';
  return 'up';
}

export const STATE_LABEL = { up: 'Up', down: 'Down', degraded: 'Flapping', pending: 'Waiting for the first check', paused: 'Paused' };
export const STATE_KIND = { up: 'ok', down: 'error', degraded: 'warn', pending: 'info', paused: 'neutral' };

/** Uptime percent as text with the precision that matters near 100%. */
export function uptimeText(v) {
  if (v == null) return '—';
  if (v >= 99.995) return '100%';
  if (v >= 99) return `${v.toFixed(2)}%`;
  return `${v.toFixed(1)}%`;
}

/** Color class for an uptime percent (SLO-like bands). */
export function uptimeKind(v) {
  if (v == null) return '';
  if (v >= 99.9) return 'ok';
  if (v >= 99) return 'warn';
  return 'error';
}

/** Days until a certificate expires (negative when it already has). */
export function certDays(iso, now = Date.now()) {
  if (!iso) return null;
  return Math.floor((new Date(iso).getTime() - now) / 86400000);
}

export function certKind(days) {
  if (days == null) return '';
  if (days < 7) return 'error';
  if (days < 21) return 'warn';
  return 'ok';
}

/**
 * Pads a probe's recent checks to n cells (oldest first) so every strip in
 * the list has the same width; missing cells are null (no check yet).
 */
export function strip(recent = [], n = 30) {
  const last = recent.slice(-n);
  return [...Array(Math.max(0, n - last.length)).fill(null), ...last];
}

/**
 * Status bar of a detail range from the chart buckets: each cell is ok,
 * partial (some checks failed), down (all failed) or empty.
 */
export function bucketState(b) {
  if (!b || b.checks === 0) return 'empty';
  if (b.failures === 0) return 'ok';
  if (b.failures >= b.checks) return 'down';
  return 'partial';
}

/**
 * Every bucket of the range, oldest first: the API returns only buckets
 * with checks, so the strip would otherwise stretch one bucket across the
 * whole width. Missing buckets have no checks (gray).
 */
export function fillBuckets(buckets = [], from, to, step) {
  if (!step || !from || !to) return buckets;
  const start = Math.floor(Date.parse(from) / 1000 / step) * step;
  const end = Date.parse(to) / 1000;
  const by = new Map(buckets.map((b) => [Math.round(Date.parse(b.at) / 1000), b]));
  const out = [];
  for (let t = start; t < end && out.length < 400; t += step) {
    out.push(by.get(t) || { at: new Date(t * 1000).toISOString(), checks: 0, failures: 0 });
  }
  return out;
}

/** Duration in seconds as "45 s", "12 min", "3 h 5 min", "2 d 4 h". */
export function duration(s) {
  if (s == null) return '—';
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(s / 86400);
  const h = Math.round((s % 86400) / 3600);
  return h ? `${d} d ${h} h` : `${d} d`;
}

/** Phase names in the order they happen, with their chart colors. */
export const PHASES = [
  ['resolve_ms', 'DNS', '--c5'],
  ['connect_ms', 'Connect', '--c2'],
  ['tls_ms', 'TLS', '--c4'],
  ['processing_ms', 'Server', '--c1'],
  ['transfer_ms', 'Transfer', '--c3'],
];

/** Chart series of the phase averages per bucket (only phases that happened). */
export function phaseSeries(buckets = []) {
  const out = [];
  for (const [key, name, color] of PHASES) {
    const points = buckets.map((b) => [Date.parse(b.at) / 1000, b.phases?.[key] || null]);
    if (points.some(([, v]) => v)) out.push({ name, color, points });
  }
  return out;
}

/** One-line description of a module's settings for lists. */
export function moduleSummary(m) {
  const c = m?.config || {};
  switch (m?.prober) {
    case 'http': {
      const h = c.http || {};
      const parts = [h.method || 'GET'];
      parts.push(h.valid_status_codes?.length ? `expects ${h.valid_status_codes.join(', ')}` : 'expects 2xx');
      if (h.no_follow_redirects) parts.push('no redirects');
      if (h.proxy_url) parts.push('via proxy');
      if (h.basic_auth || h.bearer_token) parts.push('authenticated');
      if (h.insecure_skip_verify) parts.push('any certificate');
      const n = (h.fail_if_body_matches?.length || 0) + (h.fail_if_body_not_matches?.length || 0) + (h.fail_if_header_not_matches?.length || 0);
      if (n) parts.push(`${n} content check${n > 1 ? 's' : ''}`);
      return parts.join(', ');
    }
    case 'tcp': {
      const t = c.tcp || {};
      const parts = [t.tls ? 'TLS handshake' : 'connect'];
      if (t.query_response?.length) parts.push(`${t.query_response.length}-step dialogue`);
      if (t.proxy_url) parts.push('via proxy');
      return parts.join(', ');
    }
    case 'icmp': {
      const i = c.icmp || {};
      const parts = [`${i.count || 3} pings`];
      parts.push(i.max_loss_percent != null ? `max ${i.max_loss_percent}% loss` : 'one reply is enough');
      return parts.join(', ');
    }
    case 'dns': {
      const d = c.dns || {};
      const parts = [`${d.query_type || 'A'} at ${d.server || '1.1.1.1'}`];
      if (d.transport === 'tcp') parts.push('over TCP');
      if (d.fail_if_no_answer) parts.push('needs an answer');
      if (d.answer_matches?.length) parts.push(`${d.answer_matches.length} answer check${d.answer_matches.length > 1 ? 's' : ''}`);
      return parts.join(', ');
    }
  }
  return '';
}

/** A fresh custom module for a prober, or a copy of another module. */
export function blankModule(prober = 'http', from = null) {
  if (from) {
    const copy = JSON.parse(JSON.stringify(from));
    return {
      name: `${from.name.replace(/_/g, '-')}-custom`.slice(0, 63),
      description: from.description || '',
      prober: from.prober,
      config: copy.config || {},
    };
  }
  const config = { http: { method: 'GET' }, tcp: {}, icmp: { count: 3 }, dns: { query_type: 'A', fail_if_no_answer: true } }[prober];
  return { name: '', description: '', prober, config: { [prober]: config } };
}

/** Header lines ("Name: value" per line) to an object, and back. */
export function parseHeaders(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (k) out[k] = line.slice(i + 1).trim();
  }
  return out;
}

export function headersText(h) {
  return Object.entries(h || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
}

/** Comma or space separated status codes to numbers (invalid ones dropped). */
export function parseCodes(text) {
  return String(text || '').split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 100 && n <= 599);
}

/** Lines to a list, dropping empty ones. */
export function lines(text) {
  return String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
}

/** Which modules fit a target as typed (to suggest a prober). */
export function guessProber(target) {
  const t = String(target || '').trim();
  if (/^https?:\/\//i.test(t)) return 'http';
  if (/^\[?[\w.:-]+\]?:\d+$/.test(t) && !/^\d+\.\d+\.\d+\.\d+$/.test(t)) return 'tcp';
  return null;
}

/** Sort and filter the probe list. */
export function filterProbes(list, { q = '', state = 'all', prober = 'all', env = '' } = {}) {
  const needle = q.trim().toLowerCase();
  const order = { down: 0, degraded: 1, pending: 2, up: 3, paused: 4 };
  return list
    .filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.target.toLowerCase().includes(needle) || Object.entries(p.labels || {}).some(([k, v]) => `${k}=${v}`.toLowerCase().includes(needle)))
    .filter((p) => state === 'all' || probeState(p) === state)
    .filter((p) => prober === 'all' || p.prober === prober)
    .filter((p) => !env || p.environment === env)
    .sort((a, b) => order[probeState(a)] - order[probeState(b)] || a.name.localeCompare(b.name));
}

/** Counts per state for the header chips. */
export function stateCounts(list) {
  const out = { up: 0, down: 0, degraded: 0, pending: 0, paused: 0 };
  for (const p of list) out[probeState(p)]++;
  return out;
}

/** Labels object to "k=v, k2=v2" text, and back. */
export function labelsText(labels) {
  return Object.entries(labels || {}).map(([k, v]) => `${k}=${v}`).join(', ');
}

export function parseLabels(text) {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

/**
 * The body the API takes to create or update a probe: only the fields a
 * person edits. A probe from the list also carries summary, prober and the
 * last run; the API refuses unknown fields, so sending the row back failed.
 */
export function probeBody(p, labels) {
  const out = { name: p.name, target: p.target, module: p.module, interval_s: p.interval_s, timeout_s: p.timeout_s, environment: p.environment || '', labels };
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
  return out;
}
