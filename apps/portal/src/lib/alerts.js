// Alert rule helpers shared by the alert pages: units, descriptions, defaults.
import { count, ms, pct, rate } from '../format.js';
import { moduleOn } from './features.js';

export const KINDS = [
  { id: 'apm', label: 'APM', hint: 'error rate, latency or Apdex of a service', module: 'apm' },
  { id: 'metrics', label: 'Metrics', hint: 'any PromQL expression', module: 'metrics' },
  { id: 'logs', label: 'Logs', hint: 'number of log lines matching a LogsQL filter', module: 'logs' },
  { id: 'events', label: 'Events', hint: 'number of events of a type', module: 'events' },
  { id: 'rum', label: 'Frontend', hint: 'Web Vitals at p75 of your real users, or the share of sessions with errors or rage clicks', module: 'rum' },
  { id: 'heartbeat', label: 'Heartbeat', hint: 'a job or service pings a URL on schedule; fires when it goes silent' },
  { id: 'probe', label: 'Probe', hint: 'a synthetic probe fails, loses uptime or slows down', module: 'synthetics' },
  { id: 'llm', label: 'AI', hint: 'what LLM and agent calls cost, how many tokens they use, how often they fail or how slow they are', module: 'llm' },
  { id: 'slo', label: 'SLO', hint: 'an SLO spends its error budget too fast (the multiwindow burn-rate alerts of the SLO page)', module: 'slo' },
];

// SLO rules watch the page (fast burn) or the ticket (slow burn) alerts.
export const SLO_METRICS = [
  { id: 'page', label: 'Page: fast burn (2% of the budget in 1 hour, 5% in 6 hours)' },
  { id: 'ticket', label: 'Ticket: slow burn (10% of the budget in 1 or 3 days)' },
];

// Which states notify (notify_on); firing also sends "resolved".
export const NOTIFY_STATES = [
  { id: 'firing', label: 'Firing', hint: 'and resolved' },
  { id: 'nodata', label: 'No data', hint: 'data stopped coming in' },
  { id: 'error', label: 'Error', hint: 'the rule cannot be evaluated' },
];

// Reminders while an alert keeps firing (renotify_every_s); the API takes 15 min to 7 days.
export const RENOTIFY = [[0, 'Never'], [900, 'Every 15 min'], [1800, 'Every 30 min'], [3600, 'Every hour'], [14400, 'Every 4 hours'], [43200, 'Every 12 hours'], [86400, 'Every day']];

/** What a rule without notify_on notifies, as the API decides (alerts.DefaultNotifyOn). */
export function defaultNotifyOn(kind) {
  return ['apm', 'heartbeat', 'probe'].includes(kind) ? ['firing', 'nodata'] : ['firing'];
}

/** The rule's notify_on with one state turned on or off, in the API's order. */
export function toggleNotify(rule, state, on) {
  const cur = new Set(rule.notify_on || defaultNotifyOn(rule.kind));
  if (on) cur.add(state); else cur.delete(state);
  return NOTIFY_STATES.map((s) => s.id).filter((s) => cur.has(s));
}

/**
 * One line on where and when a rule notifies. channels is the account's
 * channel list (names by id).
 */
export function describeNotify(rule, channels = []) {
  const on = rule.notify_on || defaultNotifyOn(rule.kind);
  const states = NOTIFY_STATES.filter((s) => on.includes(s.id)).map((s) => s.label.toLowerCase());
  const what = states.length ? states.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'nothing';
  const ids = rule.channel_ids || [];
  const where = ids.length
    ? ids.map((id) => channels.find((c) => c.id === id)?.name || 'a deleted channel').join(', ')
    : 'every channel';
  const remind = rule.renotify_every_s > 0 && on.includes('firing')
    ? `, reminds ${(RENOTIFY.find(([v]) => v === rule.renotify_every_s)?.[1] || `every ${Math.round(rule.renotify_every_s / 60)} min`).toLowerCase()} while firing`
    : '';
  return `Notifies ${where} on ${what}${remind}.`;
}

/**
 * The rule "Notify when it breaches" creates from an SLO: page burn is
 * critical, ticket burn a warning. The environment is kept only when the
 * account has it (rules take the account's environments).
 */
export function sloAlertRule(slo, metric = 'page', envNames = []) {
  return {
    ...blankRule(),
    name: `${slo.name} ${metric === 'page' ? 'fast burn' : 'slow burn'}`.slice(0, 100),
    kind: 'slo', op: '>=', threshold: 1, window_s: 300, for_s: 0,
    severity: metric === 'page' ? 'critical' : 'warning',
    environment: envNames.includes(slo.environment) ? slo.environment : '',
    notify_on: ['firing'],
    config: { ...blankRule().config, metric, slo: slo.id },
  };
}

/**
 * Kinds an account can pick: each reads its module's data (heartbeats need
 * none beyond alerts). The kind of the rule being edited always stays, so an
 * old rule still opens after its module was turned off.
 */
export function kindsFor(me, current) {
  return KINDS.filter((k) => !k.module || moduleOn(me, k.module) || k.id === current);
}

export const LLM_METRICS = [
  { id: 'cost', label: 'Cost', unit: 'USD' },
  { id: 'tokens', label: 'Tokens', unit: 'tokens' },
  { id: 'calls', label: 'Model calls', unit: 'calls' },
  { id: 'error_rate', label: 'Error rate', unit: '%' },
  { id: 'latency_p95', label: 'Latency p95', unit: 'ms' },
];

// AI budgets look at longer windows: an hour or a day of spend.
export const LLM_WINDOWS = [[300, '5 min'], [900, '15 min'], [3600, '1 hour'], [21600, '6 hours'], [86400, '24 hours']];

/** US dollars with cents, or two significant digits below a cent. */
export function usd(v) {
  if (!Number.isFinite(v)) return '—';
  if (v !== 0 && Math.abs(v) < 0.01) return `$${Number(v.toPrecision(2))}`;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }).format(v);
}

export const PROBE_METRICS = [
  { id: 'failures', label: 'Failed checks in a row', unit: 'checks' },
  { id: 'uptime', label: 'Uptime', unit: '%' },
  { id: 'latency_p95', label: 'Response time p95', unit: 'ms' },
];

// Expected maximum silence of a heartbeat (the rule's window).
export const HEARTBEAT_INTERVALS = [[60, '1 min'], [300, '5 min'], [900, '15 min'], [3600, '1 hour'], [21600, '6 hours'], [43200, '12 hours'], [86400, '24 hours']];
export const HEARTBEAT_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The URL a job pings: the heartbeat's own token is the whole credential. */
export function heartbeatURL(token) {
  return `${window.location.origin}/api/heartbeats/${token || '<token>'}/ping`;
}

/** A URL-safe slug derived from a heartbeat's name. */
export function slugify(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/^[^a-z0-9]+/, '');
}

export const RUM_METRICS = [
  { id: 'lcp_p75', label: 'LCP p75', unit: 'ms' },
  { id: 'inp_p75', label: 'INP p75', unit: 'ms' },
  { id: 'cls_p75', label: 'CLS p75', unit: '' },
  { id: 'fcp_p75', label: 'FCP p75', unit: 'ms' },
  { id: 'ttfb_p75', label: 'TTFB p75', unit: 'ms' },
  { id: 'error_rate', label: 'Sessions with errors', unit: '%' },
  { id: 'rage_rate', label: 'Sessions with rage clicks', unit: '%' },
];

export const APM_METRICS = [
  { id: 'error_rate', label: 'Error rate', unit: '%' },
  { id: 'latency_p95', label: 'Latency p95', unit: 'ms' },
  { id: 'latency_p99', label: 'Latency p99', unit: 'ms' },
  { id: 'throughput', label: 'Throughput', unit: 'req/s' },
  { id: 'apdex', label: 'Apdex', unit: '' },
];

export const WINDOWS = [[60, '1 min'], [120, '2 min'], [300, '5 min'], [900, '15 min'], [3600, '1 hour']];
export const FORS = [[0, 'immediately'], [60, '1 min'], [120, '2 min'], [300, '5 min'], [900, '15 min']];
export const SEVERITIES = ['critical', 'warning', 'info'];
export const OPS = ['>', '>=', '<', '<='];

export const STATE_KIND = { firing: 'error', pending: 'warn', ok: 'ok', nodata: 'neutral', error: 'warn' };
export const STATE_LABEL = { firing: 'Firing', pending: 'Pending', ok: 'OK', nodata: 'No data', error: 'Error' };

/** Unit of the rule's value as shown to the user. */
export function unitOf(rule) {
  if (rule.kind === 'apm') return APM_METRICS.find((m) => m.id === rule.config?.metric)?.unit ?? '';
  if (rule.kind === 'rum') return RUM_METRICS.find((m) => m.id === rule.config?.metric)?.unit ?? '';
  if (rule.kind === 'logs') return 'lines';
  if (rule.kind === 'events') return 'events';
  if (rule.kind === 'heartbeat') return 's';
  if (rule.kind === 'probe') return PROBE_METRICS.find((m) => m.id === rule.config?.metric)?.unit ?? '';
  if (rule.kind === 'llm') return LLM_METRICS.find((m) => m.id === rule.config?.metric)?.unit ?? '';
  if (rule.kind === 'slo') return '× threshold';
  return '';
}

// The API stores error rates as ratios; people think in percent.
const isPercent = (rule) => ((rule.kind === 'apm' || rule.kind === 'llm') && rule.config?.metric === 'error_rate') || (rule.kind === 'rum' && /_rate$/.test(rule.config?.metric || ''));

export function thresholdToInput(rule, v) {
  if (!Number.isFinite(v)) return '';
  return isPercent(rule) ? String(+(v * 100).toFixed(6)) : String(v);
}

export function inputToThreshold(rule, s) {
  const v = Number(String(s).trim().replace(',', '.'));
  if (String(s).trim() === '' || !Number.isFinite(v)) return NaN;
  return isPercent(rule) ? v / 100 : v;
}

/** Formats a measured or threshold value in the rule's unit. */
export function formatValue(rule, v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (rule.kind === 'rum') {
    const m = rule.config?.metric || '';
    if (/_rate$/.test(m)) return pct(v);
    if (m === 'cls_p75') return Number(v).toFixed(3);
    return ms(v);
  }
  if (rule.kind === 'apm') {
    switch (rule.config?.metric) {
      case 'error_rate': return pct(v);
      case 'latency_p95':
      case 'latency_p99': return ms(v);
      case 'throughput': return `${rate(v)} req/s`;
      case 'apdex': return v.toFixed(2);
      default: return String(v);
    }
  }
  if (rule.kind === 'logs' || rule.kind === 'events') return count(v);
  if (rule.kind === 'probe') {
    if (rule.config?.metric === 'uptime') return `${+v.toFixed(3)}%`;
    if (rule.config?.metric === 'latency_p95') return ms(v);
    return `${Math.round(v)} failed`;
  }
  if (rule.kind === 'llm') {
    switch (rule.config?.metric) {
      case 'cost': return usd(v);
      case 'tokens': return `${count(v)} tokens`;
      case 'calls': return `${count(v)} calls`;
      case 'error_rate': return pct(v);
      case 'latency_p95': return ms(v);
      default: return String(v);
    }
  }
  // The worst burn over its alert threshold: 1 fires.
  if (rule.kind === 'slo') return `${+v.toFixed(2)}× threshold`;
  if (rule.kind === 'heartbeat') {
    if (v < 120) return `${Math.round(v)} s`;
    if (v < 7200) return `${Math.round(v / 60)} min`;
    return `${+(v / 3600).toFixed(1)} h`;
  }
  return Math.abs(v) >= 1000 || Number.isInteger(v) ? count(v) : v.toPrecision(3);
}

const windowLabel = (s) => WINDOWS.find(([v]) => v === s)?.[1] || LLM_WINDOWS.find(([v]) => v === s)?.[1] || HEARTBEAT_INTERVALS.find(([v]) => v === s)?.[1]
  || (s % 3600 === 0 ? `${s / 3600} hours` : `${Math.round(s / 60)} min`);

/**
 * One-line, human description of the condition. names maps probe ids to
 * names (the rule only holds the id).
 */
export function describe(rule, names = {}) {
  const c = rule.config || {};
  if (rule.kind === 'probe') {
    const probe = names[c.probe] || 'the probe';
    const forPart = rule.for_s > 0 ? ` for ${windowLabel(rule.for_s)}` : '';
    if (c.metric === 'failures') return `${probe} fails ${rule.op === '>' ? 'more than ' : ''}${Math.round(rule.threshold)} check${rule.threshold === 1 ? '' : 's'} in a row${forPart}`;
    const what = c.metric === 'uptime' ? 'uptime' : 'response time p95';
    return `${what} of ${probe} ${rule.op} ${formatValue(rule, rule.threshold)} over ${windowLabel(rule.window_s)}${forPart}`;
  }
  if (rule.kind === 'slo') {
    const slo = names[c.slo] || 'the SLO';
    const forPart = rule.for_s > 0 ? ` for ${windowLabel(rule.for_s)}` : '';
    return `${slo} burns its error budget ${c.metric === 'ticket' ? 'too fast for days (ticket)' : 'fast (page)'}${forPart}`;
  }
  if (rule.kind === 'heartbeat') {
    const env = rule.environment ? ` in ${rule.environment}` : '';
    const grace = rule.for_s > 0 ? ` (plus ${windowLabel(rule.for_s)} of grace)` : '';
    return `${c.heartbeat || 'the heartbeat'}${env} is silent for more than ${windowLabel(rule.window_s)}${grace}`;
  }
  let what;
  switch (rule.kind) {
    case 'apm': {
      const m = APM_METRICS.find((x) => x.id === c.metric)?.label.toLowerCase() || c.metric;
      what = `${m} of ${c.service}${c.operation ? ` ${c.operation}` : ''}`;
      break;
    }
    case 'logs': what = `log lines matching ${c.query}`; break;
    case 'events': what = `${c.event_type || 'all'} events${c.search ? ` containing "${c.search}"` : ''}`; break;
    case 'llm': {
      const m = LLM_METRICS.find((x) => x.id === c.metric)?.label.toLowerCase() || c.metric;
      const scope = [c.service, c.model].filter(Boolean).join(' on ');
      what = `AI ${m}${scope ? ` of ${scope}` : ''}`;
      break;
    }
    case 'rum': what = `${RUM_METRICS.find((x) => x.id === c.metric)?.label.toLowerCase() || c.metric}${c.url ? ` on ${c.url}` : ''}`; break;
    default: what = c.query;
  }
  const env = rule.environment ? ` in ${rule.environment}` : '';
  const forPart = rule.for_s > 0 ? ` for ${windowLabel(rule.for_s)}` : '';
  return `${what}${env} ${rule.op} ${formatValue(rule, rule.threshold)} over ${windowLabel(rule.window_s)}${forPart}`;
}

export function blankRule() {
  return {
    name: '', kind: 'apm', op: '>', threshold: 0.05, window_s: 300, for_s: 120, severity: 'warning', environment: '', enabled: true,
    notify_on: defaultNotifyOn('apm'), renotify_every_s: 0, channel_ids: [],
    config: { service: '', operation: '', metric: 'error_rate', query: '', event_type: '', search: '', url: '', heartbeat: '', probe: '', model: '', slo: '' },
  };
}

// Condition defaults of each kind. Switching kind resets the condition to
// them: a metric or window left over from another kind is invalid for this one
// (e.g. APM with the Frontend's lcp_p75, or a heartbeat's 1 hour window).
const KIND_DEFAULTS = {
  apm: { metric: 'error_rate', op: '>', threshold: 0.05, window_s: 300, for_s: 120 },
  metrics: { op: '>', threshold: 0, window_s: 300, for_s: 120 },
  logs: { op: '>', threshold: 100, window_s: 300, for_s: 120 },
  events: { op: '>', threshold: 100, window_s: 300, for_s: 120 },
  rum: { metric: 'lcp_p75', op: '>', threshold: 4000, window_s: 900, for_s: 120 },
  // The condition is fixed: silence (in seconds) above the expected interval.
  heartbeat: { op: '>', threshold: 3600, window_s: 3600, for_s: 0 },
  probe: { metric: 'failures', op: '>=', threshold: 2, window_s: 300, for_s: 0 },
  llm: { metric: 'cost', op: '>', threshold: 50, window_s: 3600, for_s: 0 },
  // Fixed comparison: the worst burn over its threshold reaches 1.
  slo: { metric: 'page', op: '>=', threshold: 1, window_s: 300, for_s: 0 },
};

/**
 * The rule with another kind: the condition and the notified states reset to
 * the kind's defaults; name, environment, reminders and channels stay.
 */
export function switchKind(rule, kind) {
  const { metric = blankRule().config.metric, ...cond } = KIND_DEFAULTS[kind];
  return { ...rule, kind, ...cond, notify_on: defaultNotifyOn(kind), config: { ...rule.config, metric } };
}

/** Client-side checks mirroring the API (the API stays the authority). */
export function validate(rule) {
  const c = rule.config || {};
  if (!rule.name?.trim()) return 'Give the alert a name.';
  if (rule.name.trim().length > 100) return 'The name is too long (100 characters max).';
  if (!Number.isFinite(rule.threshold)) return 'The threshold must be a number.';
  if (rule.kind === 'apm' && !c.service) return 'Pick a service.';
  if ((rule.kind === 'metrics' || rule.kind === 'logs') && !c.query?.trim()) return 'Write a query.';
  if (rule.kind === 'logs' && c.query.includes('|')) return 'Log alerts take a LogsQL filter: pipes are not allowed.';
  if (rule.kind === 'rum' && !RUM_METRICS.some((m) => m.id === c.metric)) return 'Pick a frontend metric.';
  if (rule.kind === 'rum' && c.url && /_rate$/.test(c.metric)) return 'Session rates cannot be narrowed by url.';
  if (rule.kind === 'heartbeat' && !HEARTBEAT_SLUG.test(c.heartbeat || '')) return 'Give the heartbeat a slug: 1 to 64 lowercase letters, digits, - or _.';
  if (rule.kind === 'probe' && !c.probe) return 'Pick a probe.';
  if (rule.kind === 'probe' && !PROBE_METRICS.some((m) => m.id === c.metric)) return 'Pick what to watch on the probe.';
  if (rule.kind === 'llm' && !LLM_METRICS.some((m) => m.id === c.metric)) return 'Pick what to watch on the AI calls.';
  if (rule.kind === 'slo' && !/^[0-9a-f]{16}$/.test(c.slo || '')) return 'Pick an SLO.';
  if (rule.kind === 'slo' && !SLO_METRICS.some((m) => m.id === c.metric)) return 'Pick the page or the ticket alerts.';
  if (rule.notify_on && rule.notify_on.length === 0) return 'Pick at least one state to notify (or mute the alert instead).';
  if (rule.renotify_every_s && (rule.renotify_every_s < 900 || rule.renotify_every_s > 604800)) return 'Reminders go from every 15 minutes to every 7 days.';
  return null;
}

/** SLO names by id, for the rules of kind slo (empty without any). */
export async function sloNames(rules, load) {
  if (!(rules || []).some((r) => r.kind === 'slo')) return {};
  try {
    const list = await load();
    return Object.fromEntries((list || []).map((s) => [s.id, s.name]));
  } catch {
    return {};
  }
}

/** Probe names by id, for the rules of kind probe (empty without any). */
export async function probeNames(rules, load) {
  if (!(rules || []).some((r) => r.kind === 'probe')) return {};
  try {
    const r = await load();
    return Object.fromEntries((r?.probes || []).map((p) => [p.id, p.name]));
  } catch {
    return {};
  }
}
