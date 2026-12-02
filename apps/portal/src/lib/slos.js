// SLO helpers: labels, formatting, form <-> API payload and list logic.
// The API computes every number (services/internal/api/slo_eval.go); this
// file only presents them.

/** Histogram bounds (ms) a latency threshold must be one of (LatencyHistogram.BOUNDS_MS). */
export const LATENCY_BOUNDS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
export const WINDOW_DAYS = [7, 14, 28, 30];
export const OBJECTIVE_PRESETS = ['90', '95', '99', '99.5', '99.9', '99.95', '99.99'];

export const STATE_LABEL = { breaching: 'Breaching', exhausted: 'Budget exhausted', warning: 'Warning', ok: 'OK', no_data: 'No data' };
export const STATE_KIND = { breaching: 'error', exhausted: 'error', warning: 'warn', ok: 'ok', no_data: '' };
export const STATE_HINT = {
  breaching: 'A page alert is firing: the budget burns fast enough to need someone now.',
  exhausted: 'The error budget of the window is spent: the objective is not met.',
  warning: 'A ticket alert is firing: the budget burns faster than it should.',
  ok: 'Within the objective and no burn-rate alert firing.',
  no_data: 'No server or consumer spans in the window: an SLO without traffic is never reported healthy.',
};
const STATE_ORDER = { breaching: 0, exhausted: 1, warning: 2, no_data: 3, ok: 4 };

export const ALERT_LABEL = {
  page_fast: 'Fast burn',
  page_slow: 'Sustained burn',
  ticket_fast: 'Slow burn',
  ticket_slow: 'Gradual burn',
};

export const WINDOW_LABEL = { '5m': '5 min', '30m': '30 min', '1h': '1 hour', '2h': '2 hours', '6h': '6 hours', '1d': '1 day', '3d': '3 days', window: 'SLO window' };
export const BURN_WINDOWS = ['5m', '30m', '1h', '2h', '6h', '1d', '3d', 'window'];

/** 0.999 -> "99.9%", trailing zeros trimmed, at most 4 decimals. */
export function percent(ratio, maxDecimals = 4) {
  if (ratio == null || !Number.isFinite(ratio)) return '—';
  const s = (ratio * 100).toFixed(maxDecimals).replace(/\.?0+$/, '');
  return `${s === '-0' ? '0' : s}%`;
}

/**
 * An SLI next to its objective needs one more decimal than the objective
 * (99.95% against 99.9%) but never noise: 99.9512% reads as 99.95%.
 */
export function sliText(sli, objective) {
  if (sli == null || !Number.isFinite(sli)) return '—';
  const decimals = Math.min(4, Math.max(1, decimalsOf(objective) + 1));
  const p = Math.floor(sli * 100 * 10 ** decimals) / 10 ** decimals; // floor: 99.99 never shows as 100%
  return `${p.toFixed(decimals).replace(/\.?0+$/, '')}%`;
}

function decimalsOf(objective) {
  if (!Number.isFinite(objective)) return 1;
  const s = String(+(objective * 100).toFixed(4));
  return s.includes('.') ? s.split('.')[1].length : 0;
}

/** Budget remaining as a percent; negative when overspent. */
export function budgetText(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const p = v * 100;
  if (Math.abs(p) >= 100) return `${Math.round(p)}%`;
  return `${p.toFixed(1).replace(/\.0$/, '')}%`;
}

/** Burn rate as a multiple of the sustainable rate. */
export function burnText(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v === 0) return '0×';
  if (v >= 100) return `${Math.round(v)}×`;
  if (v >= 10) return `${v.toFixed(1)}×`;
  if (v >= 0.01) return `${v.toFixed(2)}×`;
  return '<0.01×';
}

/** Burn-rate severity against the alert thresholds, for coloring cells. */
export function burnKind(v, pageAt = 14.4, ticketAt = 1) {
  if (!Number.isFinite(v)) return '';
  if (v >= pageAt) return 'error';
  if (v > ticketAt) return 'warn';
  return '';
}

/** Seconds -> "3 d 4 h", "5 h 10 min", "12 min"; null -> "—". */
export function durationText(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  if (seconds <= 0) return 'now';
  const m = Math.floor(seconds / 60);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d > 0) return h ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.max(1, m)} min`;
}

export function sliLabel(slo) {
  return slo.sli === 'latency' ? `Latency ≤ ${msText(slo.latency_threshold_ms)}` : 'Availability';
}

export function msText(v) {
  return v >= 1000 ? `${v / 1000} s` : `${v} ms`;
}

export function operationLabel(op) {
  return !op || op === '*' ? 'all operations' : op;
}

/** One sentence: what the SLO promises. */
export function describe(slo) {
  const target = `${slo.service || '…'}${slo.operation && slo.operation !== '*' ? ` ${slo.operation}` : ''}`;
  const what = slo.sli === 'latency'
    ? `of requests to ${target} complete in ${msText(slo.latency_threshold_ms)} or less`
    : `of requests to ${target} succeed`;
  return `${percent(slo.objective)} ${what} over ${slo.window_days} days`;
}

/** The good-event definition, with the semantic convention attributes it reads. */
export function goodEventText(slo) {
  if (slo.sli === 'latency') return `span duration ≤ ${msText(slo.latency_threshold_ms)} (errors count as good: availability is a separate SLO)`;
  return 'span status is not ERROR and, for SERVER spans, http.response.status_code < 500';
}

export function sortSlos(list) {
  return [...list].sort((a, b) => (STATE_ORDER[a.status?.state] ?? 5) - (STATE_ORDER[b.status?.state] ?? 5)
    || (a.status?.error_budget_remaining ?? 1) - (b.status?.error_budget_remaining ?? 1)
    || a.name.localeCompare(b.name));
}

/** state: 'all' | a state ('breaching' also matches 'exhausted'); q matches name, service, operation, env. */
export function filterSlos(list, { state = 'all', q = '' } = {}) {
  const needle = q.trim().toLowerCase();
  return list.filter((s) => {
    const st = s.status?.state;
    if (state !== 'all' && !(st === state || (state === 'breaching' && st === 'exhausted'))) return false;
    return !needle || `${s.name} ${s.service} ${s.operation} ${s.environment} ${s.description}`.toLowerCase().includes(needle);
  });
}

export function countByState(list) {
  const out = { breaching: 0, exhausted: 0, warning: 0, ok: 0, no_data: 0 };
  for (const s of list) if (s.status && out[s.status.state] != null) out[s.status.state]++;
  return out;
}

/** Firing alert with the highest severity, or null. */
export function topAlert(status) {
  const firing = (status?.alerts || []).filter((a) => a.firing);
  return firing.find((a) => a.severity === 'page') || firing[0] || null;
}

/** Thresholds of the alerts on this SLO (scaled to its window by the API). */
export function thresholdsOf(status) {
  const out = {};
  for (const a of status?.alerts || []) out[a.name] = a.threshold;
  return out;
}

export function blankForm() {
  return { name: '', description: '', environment: '', service: '', operation: '*', sli: 'availability', latency_threshold_ms: 250, objective: '99.9', window_days: 30 };
}

/** API definition -> form (objective as a percent string, so typing never fights rounding). */
export function toForm(slo) {
  return {
    name: slo.name, description: slo.description || '', environment: slo.environment, service: slo.service, operation: slo.operation || '*',
    sli: slo.sli, latency_threshold_ms: slo.sli === 'latency' ? slo.latency_threshold_ms : 250,
    objective: String(+(slo.objective * 100).toFixed(4)), window_days: slo.window_days,
  };
}

export function parseObjective(text) {
  const s = String(text ?? '').trim().replace(',', '.').replace(/%$/, '');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) return NaN;
  return +(Number(s) / 100).toFixed(6);
}

/** Form -> API payload. */
export function toPayload(form) {
  return {
    name: form.name.trim(), description: form.description.trim(), environment: form.environment, service: form.service.trim(),
    operation: form.operation || '*', sli: form.sli,
    latency_threshold_ms: form.sli === 'latency' ? Number(form.latency_threshold_ms) : 0,
    objective: parseObjective(form.objective), window_days: Number(form.window_days),
  };
}

/** First problem with the form, or null. `forPreview` skips the name. */
export function validateForm(form, forPreview = false) {
  if (!forPreview && !form.name.trim()) return 'Give the SLO a name.';
  if (form.name.length > 100) return 'The name is at most 100 characters.';
  if (form.description.length > 500) return 'The description is at most 500 characters.';
  if (!form.environment) return 'Pick an environment.';
  if (!form.service.trim()) return 'Pick a service.';
  if (form.sli === 'latency' && !LATENCY_BOUNDS.includes(Number(form.latency_threshold_ms))) return 'Pick a latency threshold.';
  const o = parseObjective(form.objective);
  if (!(o > 0.5 && o < 1)) return 'The objective is a percentage above 50 and below 100, for example 99.9.';
  if (!WINDOW_DAYS.includes(Number(form.window_days))) return 'Pick a window of 7, 14, 28 or 30 days.';
  return null;
}

/** Error budget in events and in time for an objective and window. */
export function budgetAllowance(objective, windowDays) {
  if (!(objective > 0 && objective < 1)) return null;
  const minutes = (1 - objective) * windowDays * 24 * 60;
  return { ratio: 1 - objective, downtime: minutes * 60 };
}

/** y range for an SLI chart: the objective and the data visible, never squashed against 0. */
export function sliRange(points, objective) {
  const values = (points || []).map((p) => p[1]).filter(Number.isFinite);
  const allowed = 1 - (objective || 0.99);
  let lo = Math.min(objective - allowed * 2, ...values);
  lo = Math.max(0, lo - (1 - lo) * 0.1);
  return [lo, 1];
}

/** y range for the budget chart: always shows 0 and 100%, and how far below 0 it went. */
export function budgetRange(points) {
  const values = (points || []).map((p) => p[1]).filter(Number.isFinite);
  const lo = Math.min(0, ...values);
  return [lo < 0 ? lo * 1.1 : 0, 1];
}
