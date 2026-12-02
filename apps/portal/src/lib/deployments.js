// Pure helpers for the Deployments pages (APM -> Deployments): labels,
// comparisons, deltas and chart series. The thresholds mirror the Flink job
// (io.nochaos.oop.stream.deploy.Verdicts) so a colored delta agrees with the
// verdict the job wrote.

export const RULES = {
  minSamples: 50,
  zCritical: 2.58,
  minErrorDelta: 0.01,
  minLatencyChange: 0.2,
  minLatencyDeltaMs: 10,
  checkpointsMin: [5, 15, 30],
};

export const VERDICTS = ['regression', 'improvement', 'neutral', 'inconclusive', 'pending'];

const VERDICT_KIND = { regression: 'error', improvement: 'ok', neutral: '', inconclusive: 'warn', pending: 'info' };
const VERDICT_LABEL = { regression: 'Regression', improvement: 'Improvement', neutral: 'Neutral', inconclusive: 'Inconclusive', pending: 'Pending' };
const STATUS = {
  in_progress: { kind: 'info', label: 'Rolling out' },
  completed: { kind: 'ok', label: 'Completed' },
  rolled_back: { kind: 'warn', label: 'Rolled back' },
};
const COMPARISON_LABEL = { concurrent: 'Concurrent (canary)', baseline: 'Baseline (30 min before)', none: 'Not enough traffic' };

export const verdictKind = (v) => VERDICT_KIND[v] ?? '';
export const verdictLabel = (v) => VERDICT_LABEL[v] ?? (v || '—');
export const statusKind = (s) => STATUS[s]?.kind ?? '';
export const statusLabel = (s) => STATUS[s]?.label ?? (s || '—');
export const comparisonLabel = (c) => COMPARISON_LABEL[c] ?? (c || '—');

/** "1.4.2 → 1.5.0", or just the new version when the previous one is unknown. */
export function versionTransition(d) {
  if (!d) return '';
  return d.previous_version ? `${d.previous_version} → ${d.version}` : d.version;
}

/** "at 15 min" / "final at 30 min" / "first verdict at 5 min". */
export function checkpointText(d) {
  if (!d || !d.checkpoint_min) return `first verdict at ${RULES.checkpointsMin[0]} min`;
  return `${d.final ? 'final' : 'latest'} at ${d.checkpoint_min} min`;
}

const empty = { count: 0, errors: 0, error_rate: 0, p50_ms: 0, p95_ms: 0 };

/**
 * The control side an operation (or deployment) was judged against: the one
 * named by comparison, else the side with traffic (baseline first).
 */
export function controlOf(row) {
  if (!row) return { side: 'baseline', stats: empty };
  if (row.comparison === 'concurrent') return { side: 'concurrent', stats: row.concurrent || empty };
  if (row.comparison === 'baseline') return { side: 'baseline', stats: row.baseline || empty };
  if ((row.baseline?.count || 0) > 0) return { side: 'baseline', stats: row.baseline };
  return { side: 'concurrent', stats: row.concurrent || empty };
}

/** Two-proportion z of candidate minus control; 0 when undefined. */
export function zScore(control, candidate) {
  const n1 = control?.count || 0;
  const n2 = candidate?.count || 0;
  if (!n1 || !n2) return 0;
  const p = ((control.errors || 0) + (candidate.errors || 0)) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return 0;
  return (candidate.errors / n2 - control.errors / n1) / se;
}

/**
 * Change of one metric from control to candidate with the job's rules:
 * kind 'bad' / 'good' when it passes the thresholds, 'flat' otherwise.
 * metric: 'error_rate' | 'p50_ms' | 'p95_ms'.
 */
export function delta(control, candidate, metric) {
  const c = control?.[metric] ?? 0;
  const n = candidate?.[metric] ?? 0;
  const abs = n - c;
  const rel = c > 0 ? abs / c : abs > 0 ? Infinity : 0;
  const enough = (control?.count || 0) >= RULES.minSamples && (candidate?.count || 0) >= RULES.minSamples;
  let kind = 'flat';
  if (enough) {
    if (metric === 'error_rate') {
      const z = zScore(control, candidate);
      if (z >= RULES.zCritical && abs >= RULES.minErrorDelta) kind = 'bad';
      else if (z <= -RULES.zCritical && abs <= -RULES.minErrorDelta) kind = 'good';
    } else if (rel >= RULES.minLatencyChange && abs >= RULES.minLatencyDeltaMs) kind = 'bad';
    else if (rel <= -RULES.minLatencyChange && abs <= -RULES.minLatencyDeltaMs) kind = 'good';
  }
  return { abs, rel, kind };
}

/** "+1.2 pp" for error rates, "+35%" for latency; "—" when there is nothing to compare. */
export function formatDelta(d, metric) {
  if (!d || !Number.isFinite(d.abs)) return '—';
  if (metric === 'error_rate') {
    const pp = d.abs * 100;
    if (Math.abs(pp) < 0.005) return '0 pp';
    return `${pp > 0 ? '+' : ''}${pp.toFixed(2)} pp`;
  }
  if (!Number.isFinite(d.rel)) return d.abs > 0 ? 'new' : '—';
  const p = d.rel * 100;
  if (Math.abs(p) < 0.5) return '0%';
  return `${p > 0 ? '+' : ''}${p.toFixed(0)}%`;
}

/** Chart series from the per-minute rollout timeline ([[unixSeconds, value]]). */
export function timelineSeries(timeline = []) {
  const share = [];
  const errNew = [];
  const errPrev = [];
  const p95New = [];
  const p95Prev = [];
  const reqNew = [];
  const reqPrev = [];
  for (const p of timeline) {
    const total = (p.new_count || 0) + (p.prev_count || 0) + (p.other_count || 0);
    share.push([p.t, total ? (p.new_count || 0) / total : 0]);
    reqNew.push([p.t, (p.new_count || 0) / 60]);
    reqPrev.push([p.t, (p.prev_count || 0) / 60]);
    if (p.new_count) {
      errNew.push([p.t, p.new_errors / p.new_count]);
      p95New.push([p.t, p.new_p95_ms]);
    }
    if (p.prev_count) {
      errPrev.push([p.t, p.prev_errors / p.prev_count]);
      p95Prev.push([p.t, p.prev_p95_ms]);
    }
  }
  return { share, errNew, errPrev, p95New, p95Prev, reqNew, reqPrev };
}

/** KPIs of the list. */
export function summarize(list = []) {
  return {
    total: list.length,
    rollingOut: list.filter((d) => d.status === 'in_progress').length,
    regressions: list.filter((d) => d.verdict === 'regression').length,
    rolledBack: list.filter((d) => d.status === 'rolled_back').length,
    services: new Set(list.map((d) => `${d.environment}\u0000${d.service}`)).size,
  };
}

/** Client-side text filter on service, environment and versions. */
export function filterDeployments(list = [], q = '') {
  const s = q.trim().toLowerCase();
  if (!s) return list;
  return list.filter((d) => `${d.service} ${d.environment} ${d.version} ${d.previous_version}`.toLowerCase().includes(s));
}

/** Traces of one operation of a service, in the deployment's environment. */
export function tracesLink(service, operation, env) {
  const q = new URLSearchParams({ service });
  if (operation) q.set('operation', operation);
  if (env) q.set('env', env);
  return `/traces?${q.toString()}`;
}

/** Service detail in the deployment's environment. */
export function serviceLink(service, env) {
  return `/services/${encodeURIComponent(service)}${env ? `?env=${encodeURIComponent(env)}` : ''}`;
}

/**
 * Chart markers for the deployments of one service: a dashed line at each
 * start, red for regressions. Invalid timestamps are skipped.
 */
export function deploymentMarkers(list = []) {
  return list
    .map((d) => ({ t: Date.parse(d.started_at) / 1000, label: versionTransition(d), color: d.verdict === 'regression' ? '--error' : '--c5' }))
    .filter((m) => Number.isFinite(m.t))
    .sort((a, b) => a.t - b.t);
}
