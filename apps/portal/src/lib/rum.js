// Real user monitoring helpers shared by the Web Vitals, Sessions and Replay
// pages: ratings, marker and timeline maths, the NDJSON reader of the replay
// stream, derivations over rrweb events for the inspector, and the session
// filters that live in the URL. Pure and testable: no React here.

/** Google's Core Web Vitals thresholds, [good, poor]; the API rates with the same table. */
export const THRESHOLDS = { LCP: [2500, 4000], CLS: [0.1, 0.25], INP: [200, 500], FCP: [1800, 3000], TTFB: [800, 1800] };

export const VITAL_NAMES = ['LCP', 'CLS', 'INP', 'FCP', 'TTFB'];
export const VITAL_LABELS = {
  LCP: 'Largest Contentful Paint', CLS: 'Cumulative Layout Shift', INP: 'Interaction to Next Paint', FCP: 'First Contentful Paint', TTFB: 'Time to First Byte',
};

export function rateVital(name, value) {
  const t = THRESHOLDS[name];
  if (!t || !Number.isFinite(value)) return 'good';
  if (value <= t[0]) return 'good';
  if (value <= t[1]) return 'needs-improvement';
  return 'poor';
}

export const RATING_KIND = { good: 'ok', 'needs-improvement': 'warn', poor: 'error' };
export const RATING_LABEL = { good: 'Good', 'needs-improvement': 'Needs work', poor: 'Poor' };

/** CLS is a score, the rest are durations people read in seconds. */
export function fmtVital(name, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (name === 'CLS') return value.toFixed(3);
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

/** mm:ss(.d) clock for the player. */
export function clock(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

/** Short human duration for lists: 42 s, 3 min 10 s, 1 h 02 min. */
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

export function sessionTitle(s) {
  if (!s) return '';
  if (s.anonymous) return 'Anonymous visitor';
  return s.user_email || s.user?.email || s.user_name || s.user?.name || s.user_id || s.user?.id || 'Visitor';
}

export function initials(s) {
  const t = sessionTitle(s);
  if (t === 'Anonymous visitor') return '?';
  return t.replace(/@.*$/, '').split(/[.\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
}

export function markerSeverity(type) {
  switch (type) {
    case 'error': case 'console_error': case 'network_error': return 'error';
    case 'rage_click': case 'dead_click': case 'slow_page': return 'warn';
    case 'navigation': return 'info';
    default: return 'neutral';
  }
}

/**
 * The worst severity among markers, for the colour of a marker count: a
 * session with only navigations is not an error, so it must not look like one.
 */
export function worstMarkerSeverity(markers) {
  let worst = 'neutral';
  for (const m of markers || []) {
    const s = markerSeverity(m?.type);
    if (RANK[s] > RANK[worst]) worst = s;
  }
  return worst;
}

export function markerLabel(type) {
  const known = {
    error: 'Error', console_error: 'Console error', network_error: 'Network error', navigation: 'Navigation',
    rage_click: 'Rage click', dead_click: 'Dead click', slow_page: 'Slow page', custom: 'Custom',
  };
  return known[type] || String(type || '').replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

const RANK = { neutral: 0, info: 1, warn: 2, error: 3 };

export function clampOffset(offset, duration) {
  if (!Number.isFinite(offset) || duration <= 0) return 0;
  return Math.min(duration, Math.max(0, offset));
}

export function fraction(offset, duration) {
  return duration > 0 ? clampOffset(offset, duration) / duration : 0;
}

/**
 * Collapse markers closer than `minPx` on a track of `widthPx`, so 400 markers
 * do not paint an unreadable bar. A cluster takes the highest severity it holds.
 */
export function clusterMarkers(markers, duration, widthPx, minPx = 8) {
  const sorted = [...(markers || [])].map((m) => ({ ...m, severity: markerSeverity(m.type), fraction: fraction(m.t, duration) })).sort((a, b) => a.fraction - b.fraction);
  const minFraction = widthPx > 0 ? minPx / widthPx : 0;
  const out = [];
  for (const m of sorted) {
    const last = out[out.length - 1];
    if (last && minFraction > 0 && m.fraction - last.fraction < minFraction) {
      last.markers.push(m);
      if (RANK[m.severity] > RANK[last.severity]) last.severity = m.severity;
      continue;
    }
    out.push({ fraction: m.fraction, offset: clampOffset(m.t, duration), severity: m.severity, markers: [m] });
  }
  return out;
}

/** Next or previous marker relative to the playhead (Shift+arrows in the player). */
export function adjacentMarker(markers, current, direction, epsilon = 250) {
  const sorted = [...(markers || [])].sort((a, b) => a.t - b.t);
  if (direction === 'next') return sorted.find((m) => m.t > current + epsilon) || null;
  for (let i = sorted.length - 1; i >= 0; i -= 1) if (sorted[i].t < current - epsilon) return sorted[i];
  return null;
}

/**
 * Event density in fixed columns, for the activity strip. Intensity uses a
 * square root: raw counts are long-tailed, and a linear scale hides all but
 * the one mutation burst.
 */
export function activityBuckets(events, startTs, duration, buckets = 120) {
  const n = Math.max(1, Math.floor(buckets));
  const width = duration > 0 ? duration / n : 0;
  const counts = new Array(n).fill(0);
  if (duration > 0) {
    for (const e of events) {
      const offset = e.timestamp - startTs;
      if (offset < 0 || offset > duration) continue;
      counts[Math.min(n - 1, Math.floor(offset / width))] += 1;
    }
  }
  const max = counts.reduce((a, b) => (b > a ? b : a), 0);
  return counts.map((count) => ({ count, intensity: max > 0 ? Math.sqrt(count / max) : 0 }));
}

/**
 * Incremental NDJSON line splitter: feed it text as it arrives and collect the
 * parsed objects. A malformed line is skipped, never fatal for the replay.
 */
export class NdjsonSplitter {
  constructor() {
    this.buffer = '';
  }

  push(text) {
    this.buffer += text;
    const out = [];
    // One cut of the buffer per push, not one per line: re-slicing the
    // remainder after every line is quadratic in the chunk size.
    let start = 0;
    let i = this.buffer.indexOf('\n');
    while (i !== -1) {
      const line = this.buffer.slice(start, i).trim();
      if (line) {
        try { out.push(JSON.parse(line)); } catch { /* skip */ }
      }
      start = i + 1;
      i = this.buffer.indexOf('\n', start);
    }
    if (start > 0) this.buffer = this.buffer.slice(start);
    return out;
  }

  end() {
    const line = this.buffer.trim();
    this.buffer = '';
    if (!line) return [];
    try { return [JSON.parse(line)]; } catch { return []; }
  }
}

export const isEvent = (e) => e && typeof e === 'object' && typeof e.timestamp === 'number' && typeof e.type === 'number';
export const hasFullSnapshot = (events) => events.some((e) => e.type === 2);

/**
 * Appends items to target in place and returns target. A replay streams
 * tens of thousands of events in batches; `target.concat(batch)` per batch
 * copies everything received so far each time (quadratic), and
 * `push(...batch)` overflows the stack on a large batch.
 */
export function appendAll(target, items) {
  for (let i = 0; i < items.length; i += 1) target.push(items[i]);
  return target;
}

/**
 * rrweb rebuilds the first full snapshot asynchronously, so a snapshot it
 * cannot rebuild (a document without an element, from a truncated or
 * hand-made recording) throws where no try/catch reaches. The
 * snapshot must be a document node (type 0) holding at least one element
 * (type 2) before the player is built.
 */
export function rebuildableSnapshot(events) {
  const full = events.find((e) => e.type === 2);
  const node = full && full.data && full.data.node;
  return !!(node && node.type === 0 && Array.isArray(node.childNodes) && node.childNodes.some((c) => c && c.type === 2));
}

// Recorded scripts never run in the replay (the iframe is sandboxed without
// allow-scripts), but rebuilding a <script>, an inline handler (onclick=...)
// or a javascript: URL makes the browser log "Blocked script execution".
// They are dropped from full snapshots, added nodes and attribute changes
// before the player sees them.
const isScript = (n) => n && n.type === 2 && typeof n.tagName === 'string' && n.tagName.toLowerCase() === 'script';
const scriptURL = /^\s*javascript:/i;
function inertAttributes(attrs) {
  if (!attrs || typeof attrs !== 'object') return attrs;
  for (const k of Object.keys(attrs)) {
    if (/^on/i.test(k) || (typeof attrs[k] === 'string' && scriptURL.test(attrs[k]))) delete attrs[k];
  }
  return attrs;
}
function pruneScripts(node) {
  if (!node) return node;
  if (node.type === 2) inertAttributes(node.attributes);
  if (Array.isArray(node.childNodes)) node.childNodes = node.childNodes.filter((c) => !isScript(c)).map(pruneScripts);
  return node;
}
export function withoutScripts(event) {
  if (!event || !event.data) return event;
  if (event.type === 2 && event.data.node) pruneScripts(event.data.node);
  else if (event.type === 3 && event.data.source === 0) {
    if (Array.isArray(event.data.adds)) event.data.adds = event.data.adds.filter((a) => !isScript(a.node)).map((a) => ({ ...a, node: pruneScripts(a.node) }));
    if (Array.isArray(event.data.attributes)) for (const a of event.data.attributes) inertAttributes(a.attributes);
  }
  return event;
}

export function findViewport(events) {
  for (const e of events) {
    if (e.type === 4 && e.data && typeof e.data.width === 'number' && typeof e.data.height === 'number') return { width: e.data.width, height: e.data.height };
  }
  return null;
}

const str = (v) => (typeof v === 'string' ? v : v === undefined ? 'undefined' : JSON.stringify(v));

/** Console entries of the recording, offsets relative to the start. */
export function consoleEntries(events, startTs) {
  const out = [];
  events.forEach((e, i) => {
    if (e.type !== 6 || !e.data || typeof e.data.plugin !== 'string' || !e.data.plugin.startsWith('rrweb/console')) return;
    const p = e.data.payload || {};
    const level = String(p.level || 'log').toLowerCase();
    out.push({ id: `c${i}`, t: e.timestamp - startTs, level: level === 'assert' ? 'error' : level, text: (Array.isArray(p.payload) ? p.payload : [p.payload]).map(str).join(' '), trace: Array.isArray(p.trace) ? p.trace : [] });
  });
  return out;
}

/** Network entries of the recording; a missing status means the request never completed. */
export function networkEntries(events, startTs) {
  const out = [];
  events.forEach((e, i) => {
    if (e.type !== 6 || !e.data || typeof e.data.plugin !== 'string' || !e.data.plugin.startsWith('rrweb/network')) return;
    const p = e.data.payload || {};
    const reqs = Array.isArray(p.requests) ? p.requests : [p];
    reqs.forEach((r, j) => {
      if (!r || typeof r !== 'object') return;
      const status = typeof r.status === 'number' ? r.status : null;
      const start = r.start_time ?? r.startTime;
      const end = r.end_time ?? r.endTime;
      out.push({
        id: `n${i}-${j}`, t: e.timestamp - startTs, method: String(r.method || 'GET').toUpperCase(), url: String(r.url || r.request_url || '(unknown)'), status,
        duration_ms: typeof start === 'number' && typeof end === 'number' ? Math.max(0, end - start) : null, error: status === null || status === 0 || status >= 400,
      });
    });
  });
  return out;
}

const INCREMENTAL = { 0: 'DOM mutation', 1: 'Mouse move', 2: 'Mouse interaction', 3: 'Scroll', 4: 'Viewport resize', 5: 'Input', 6: 'Touch move', 7: 'Media', 8: 'Stylesheet', 9: 'Canvas', 10: 'Font', 13: 'Stylesheet', 14: 'Selection' };

export function describeEvent(e) {
  switch (e.type) {
    case 0: return 'DOMContentLoaded';
    case 1: return 'Load';
    case 2: return 'Full snapshot';
    case 3: return INCREMENTAL[e.data?.source] || `Incremental ${e.data?.source}`;
    case 4: return `Meta ${e.data?.href || ''}`.trim();
    case 5: return `Custom ${e.data?.tag || ''}`.trim();
    case 6: return `Plugin ${e.data?.plugin || ''}`.trim();
    default: return `Type ${e.type}`;
  }
}

/** The session filters kept in the URL (besides the global range and env). */
export const FILTER_KEYS = ['q', 'browser', 'os', 'device_type', 'country', 'status', 'has_errors', 'has_rage_clicks', 'sort', 'order', 'url', 'user_email'];
const MULTI = new Set(['browser', 'os', 'device_type', 'country']);

/** URLSearchParams -> query object for the API (attr.* pairs included). */
export function filtersFromParams(params) {
  const q = {};
  for (const k of FILTER_KEYS) {
    const v = MULTI.has(k) ? params.getAll(k) : params.get(k);
    if (MULTI.has(k) ? v.length : v) q[k] = v;
  }
  for (const [k, v] of params.entries()) if (k.startsWith('attr.') && v) q[k] = v;
  return q;
}

/** Toggles one value of a multi-valued facet in the URL. */
export function toggleFacet(params, key, value) {
  const next = new URLSearchParams(params);
  const current = next.getAll(key);
  next.delete(key);
  const values = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  for (const v of values) next.append(key, v);
  return next;
}

/** Query string for /api/sessions from the URL params, range and env. */
export function sessionsQuery(params, range, env, cursor) {
  const q = new URLSearchParams();
  q.set('range', range);
  if (env) q.set('env', env);
  for (const [k, v] of Object.entries(filtersFromParams(params))) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else q.set(k, v);
  }
  if (cursor) q.set('cursor', cursor);
  return q.toString();
}

/** Facet lists of the API keep what the user already selected, even at zero. */
export function mergeFacets(facets, selected) {
  const out = [...(facets || [])];
  for (const v of selected) if (!out.some((f) => f.value === v)) out.push({ value: v, count: 0 });
  return out;
}
