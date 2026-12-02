// Pure helpers for the Failure patterns screens (labels, confidence
// explanations, timeline layout, evidence shaping). No React here.

export const KINDS = [['', 'All'], ['retry_storm', 'Retry storms'], ['circuit_breaker', 'Circuit breakers'], ['cascade', 'Cascades']];
export const STATUSES = [['', 'All'], ['active', 'Active'], ['resolved', 'Resolved']];

const KIND_LABEL = { retry_storm: 'Retry storm', circuit_breaker: 'Circuit breaker', cascade: 'Cascade' };
const KIND_COLOR = { retry_storm: 'var(--c7)', circuit_breaker: 'var(--c4)', cascade: 'var(--error)' };

export const kindLabel = (k) => KIND_LABEL[k] || k || '—';
export const kindColor = (k) => KIND_COLOR[k] || 'var(--c1)';

const RANGE_MS = { '15m': 15, '1h': 60, '6h': 360, '24h': 1440, '3d': 4320, '7d': 10080, '15d': 21600, '30d': 43200 };
/** Length of a range id in ms (1h when unknown). */
export const rangeMs = (id) => (RANGE_MS[id] || 60) * 60000;

/** Badge class: explicit evidence reads as solid, inferred as tentative. */
export function confidenceKind(c) {
  return { confirmed: 'ok', likely: 'info', suspected: 'warn' }[c] || '';
}

export const confidenceLabel = (c) => ({ confirmed: 'Confirmed', likely: 'Likely', suspected: 'Suspected' }[c] || c || '—');

/** What the confidence of a pattern rests on, for its badge tooltip and the detail banner. */
export function confidenceExplain(kind, confidence) {
  const t = {
    retry_storm: {
      confirmed: 'Clients reported http.request.resend_count on the CLIENT spans: the retries are explicit.',
      likely: 'Inferred: several CLIENT spans under one parent span, to the same callee and operation, all failing but the last. Clients that set http.request.resend_count make this confirmed.',
      suspected: 'Inferred from sibling CLIENT spans only.',
    },
    circuit_breaker: {
      confirmed: 'The CLIENT spans reported the circuit breaker open (resilience4j.circuitbreaker.state or circuit_breaker.state).',
      likely: 'Inferred from the call shape: an error burst, calls to the callee dropping to near zero while the caller kept serving its own requests, then calls resuming and succeeding.',
      suspected: 'Inferred from an error burst followed by a drop of calls. Silence after errors does not prove a breaker opened: the caller’s own traffic also dropped, it has no SERVER spans to compare with, or no recovery was seen yet.',
    },
    cascade: {
      confirmed: 'Confirmed by explicit evidence.',
      likely: 'The callee’s own SERVER spans started failing first; then the caller’s calls to it and the caller’s own requests, within 2 minutes.',
      suspected: 'The spikes started in the same 10 seconds, or the callee was only measured through the calls made to it (it has no SERVER spans of its own): order and cause are not established.',
    },
  };
  return t[kind]?.[confidence] || 'Advisory: a pattern inferred from spans.';
}

export function severityKind(s) {
  return { high: 'error', medium: 'warn', low: 'info' }[s] || '';
}

/** active, stale (still open in the database but not updated for 10 minutes) or resolved. */
export function statusOf(p) {
  if (p.status === 'active') return p.stale ? 'stale' : 'active';
  return 'resolved';
}

export const statusKind = (s) => ({ active: 'error', stale: 'warn', resolved: 'ok' }[s] || '');

/** "45 s", "12 min", "2 h 5 min". */
export function durationText(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 120) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** The edge a pattern is about, as people read it. */
export function edgeLabel(p) {
  return `${p.caller} → ${p.callee}`;
}

/** Client-side text filter over the loaded rows. */
export function filterPatterns(rows, q) {
  const needle = (q || '').trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((p) => [p.caller, p.callee, p.operation, p.summary, ...(p.chain || [])].join(' ').toLowerCase().includes(needle));
}

/**
 * Lays episodes out as bars on lanes (one lane per caller -> callee) over
 * [from, to] (ms). Lanes with the most recent episode first, at most
 * maxLanes; the rest is counted in `hidden`.
 */
export function timelineLanes(rows, from, to, maxLanes = 12) {
  const span = Math.max(1, to - from);
  const lanes = new Map();
  for (const p of rows) {
    const start = Date.parse(p.started_at);
    const end = Date.parse(p.ended_at || p.last_seen) || start;
    if (!Number.isFinite(start)) continue;
    const s = Math.max(from, start);
    const e = Math.min(to, Math.max(end, start));
    if (e < from || s > to) continue;
    const key = edgeLabel(p);
    if (!lanes.has(key)) lanes.set(key, { key, caller: p.caller, callee: p.callee, latest: start, bars: [] });
    const lane = lanes.get(key);
    lane.latest = Math.max(lane.latest, start);
    const left = ((s - from) / span) * 100;
    const width = Math.max(0.6, ((e - s) / span) * 100);
    lane.bars.push({ id: p.id, kind: p.kind, status: statusOf(p), left, width: Math.min(width, 100 - left), p });
  }
  // Each kind keeps its own rows, in a fixed order (storms, breakers, cascades),
  // so a colour stays on one row across the whole range; episodes of one kind
  // that overlap (a GET and a POST storm) get extra rows of that kind. Packing
  // all kinds greedily put whichever episode came first on row 0, and the rows
  // swapped colours from one cycle to the next.
  const order = KINDS.slice(1).map(([k]) => k);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  for (const lane of lanes.values()) {
    lane.bars.sort((a, b) => rank(a.kind) - rank(b.kind) || a.left - b.left || String(a.id).localeCompare(String(b.id)));
    let base = 0;
    let kind = null;
    let ends = [];
    for (const b of lane.bars) {
      if (b.kind !== kind) {
        base += ends.length;
        ends = [];
        kind = b.kind;
      }
      let t = ends.findIndex((end) => end <= b.left);
      if (t < 0) t = ends.length;
      ends[t] = b.left + b.width;
      b.track = base + t;
    }
    lane.tracks = Math.max(1, base + ends.length);
  }
  const sorted = [...lanes.values()].sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
  return { lanes: sorted.slice(0, maxLanes), hidden: Math.max(0, sorted.length - maxLanes) };
}

/** Axis ticks for the timeline: n + 1 evenly spaced timestamps (ms). */
export function timelineTicks(from, to, n = 6) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(from + ((to - from) * i) / n);
  return out;
}

/** Attempt distribution of a retry storm as bars; retried requests are those with 2 or more attempts. */
export function attemptBars(evidence) {
  const d = Array.isArray(evidence?.attempts_distribution) ? evidence.attempts_distribution : [];
  const total = d.reduce((a, b) => a + (Number(b.requests) || 0), 0);
  return d.map((b, i) => ({
    label: String(b.attempts),
    count: Number(b.requests) || 0,
    share: total ? (Number(b.requests) || 0) / total : 0,
    retried: i > 0,
  }));
}

/** Per-minute series of the episode for TimeChart ([unix seconds, value]). */
export function minuteSeries(evidence, kind) {
  const m = Array.isArray(evidence?.minutes) ? evidence.minutes : [];
  const pts = (f) => m.map((x) => [Math.floor(Date.parse(x.minute) / 1000), Number(x[f]) || 0]).filter(([t]) => Number.isFinite(t));
  const s = [{ name: 'calls', points: pts('calls'), color: '--c1' }, { name: 'errors', points: pts('errors'), color: '--error' }];
  if (kind === 'retry_storm') s.push({ name: 'retries', points: pts('retries'), color: '--c7' });
  return s;
}

/** Cascade chain, root first, with each hop's delay after the root (seconds). */
export function chainHops(evidence) {
  const hops = Array.isArray(evidence?.hops) ? evidence.hops : [];
  const t0 = hops.length ? Date.parse(hops[0].started_at) : 0;
  return hops.map((h, i) => {
    const t = Date.parse(h.started_at);
    return {
      service: h.service,
      startedAt: h.started_at,
      offsetS: Number.isFinite(t) && Number.isFinite(t0) ? Math.max(0, Math.round((t - t0) / 1000)) : 0,
      errorRate: Number(h.error_rate) || 0,
      baselineRate: Number(h.baseline_rate) || 0,
      source: h.source || '',
      root: i === 0,
    };
  });
}

/** Breaker before/during comparison; null fields when the breaker was reported, not inferred. */
export function breakerFacts(e) {
  const inferred = e?.detection !== 'explicit' && e?.calls_per_min_before != null;
  return {
    inferred,
    explicitOpenCalls: Number(e?.explicit_open_calls) || 0,
    before: Number(e?.calls_per_min_before) || 0,
    during: Number(e?.calls_per_min_during) || 0,
    drop: Number(e?.call_rate_drop) || 0,
    errorBefore: Number(e?.error_rate_before) || 0,
    burstS: Number(e?.burst_s) || 0,
    openS: Number(e?.open_s) || 0,
    recovered: !!e?.recovered,
    callerTraffic: e?.caller_traffic_ratio == null ? null : Number(e.caller_traffic_ratio),
    phases: [
      ['Error burst', e?.burst_started_at],
      ['Calls dropped', e?.open_started_at],
      ['Calls resumed', e?.recovered_at],
    ].filter(([, t]) => !!t),
  };
}

/** Error traces of a service, optionally one operation. */
export function tracesLink(service, operation) {
  const q = new URLSearchParams({ service });
  if (operation) q.set('operation', operation);
  q.set('errors', 'true');
  return `/traces?${q}`;
}

export const mapLink = (service) => `/service-map?service=${encodeURIComponent(service)}`;
export const serviceLink = (service) => `/services/${encodeURIComponent(service)}`;

/** KPI numbers from the list response. */
export function kpis(data) {
  const c = data?.counts || {};
  return {
    active: data?.active || 0,
    storms: c.retry_storm || 0,
    breakers: c.circuit_breaker || 0,
    cascades: c.cascade || 0,
    total: data?.total || 0,
  };
}
