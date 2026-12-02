import { describe, expect, it } from 'vitest';
import {
  deploymentMarkers,
  checkpointText, comparisonLabel, controlOf, delta, filterDeployments, formatDelta, serviceLink, statusKind, statusLabel,
  summarize, timelineSeries, tracesLink, verdictKind, verdictLabel, versionTransition, zScore,
} from './deployments.js';

const side = (count, errors, p50, p95) => ({ count, errors, error_rate: count ? errors / count : 0, p50_ms: p50, p95_ms: p95 });

describe('labels', () => {
  it('maps verdicts and statuses to badges', () => {
    expect(verdictKind('regression')).toBe('error');
    expect(verdictKind('improvement')).toBe('ok');
    expect(verdictKind('inconclusive')).toBe('warn');
    expect(verdictKind('pending')).toBe('info');
    expect(verdictKind('weird')).toBe('');
    expect(verdictLabel('neutral')).toBe('Neutral');
    expect(statusLabel('rolled_back')).toBe('Rolled back');
    expect(statusKind('in_progress')).toBe('info');
    expect(comparisonLabel('concurrent')).toMatch(/canary/);
  });
  it('shows the version transition', () => {
    expect(versionTransition({ previous_version: '1.4.2', version: '1.5.0' })).toBe('1.4.2 → 1.5.0');
    expect(versionTransition({ previous_version: '', version: '1.5.0' })).toBe('1.5.0');
    expect(versionTransition(null)).toBe('');
  });
  it('describes the checkpoint', () => {
    expect(checkpointText({ checkpoint_min: 0 })).toBe('first verdict at 5 min');
    expect(checkpointText({ checkpoint_min: 15, final: false })).toBe('latest at 15 min');
    expect(checkpointText({ checkpoint_min: 30, final: true })).toBe('final at 30 min');
  });
});

describe('comparisons', () => {
  it('uses the side named by the job, else the one with traffic', () => {
    const row = { baseline: side(600, 0, 30, 48), concurrent: side(200, 0, 31, 50) };
    expect(controlOf({ ...row, comparison: 'concurrent' }).side).toBe('concurrent');
    expect(controlOf({ ...row, comparison: 'baseline' }).stats.count).toBe(600);
    expect(controlOf({ ...row, comparison: 'none' }).side).toBe('baseline');
    expect(controlOf({ baseline: side(0, 0, 0, 0), concurrent: side(5, 0, 1, 1), comparison: 'none' }).side).toBe('concurrent');
    expect(controlOf(null).stats.count).toBe(0);
  });
  it('computes the two-proportion z like the job', () => {
    expect(zScore(side(200, 4, 0, 0), side(200, 24, 0, 0))).toBeCloseTo(3.919, 3);
    expect(zScore(side(0, 0, 0, 0), side(10, 1, 0, 0))).toBe(0);
    expect(zScore(side(10, 0, 0, 0), side(10, 0, 0, 0))).toBe(0);
  });
  it('colors latency deltas with both thresholds', () => {
    expect(delta(side(500, 0, 40, 48), side(500, 0, 40, 375), 'p95_ms').kind).toBe('bad');
    expect(delta(side(500, 0, 40, 48), side(500, 0, 40, 48), 'p50_ms').kind).toBe('flat');
    // +66% but only 5 ms.
    expect(delta(side(500, 0, 7.5, 7.5), side(500, 0, 12.5, 12.5), 'p50_ms').kind).toBe('flat');
    expect(delta(side(500, 0, 375, 400), side(500, 0, 175, 200), 'p50_ms').kind).toBe('good');
    // Too few requests: never colored.
    expect(delta(side(10, 0, 40, 48), side(10, 0, 400, 480), 'p95_ms').kind).toBe('flat');
  });
  it('colors error deltas only when significant and at least a point', () => {
    expect(delta(side(1000, 5, 0, 0), side(1000, 60, 0, 0), 'error_rate').kind).toBe('bad');
    expect(delta(side(1000, 60, 0, 0), side(1000, 5, 0, 0), 'error_rate').kind).toBe('good');
    expect(delta(side(80, 0, 0, 0), side(80, 4, 0, 0), 'error_rate').kind).toBe('flat');
  });
  it('formats deltas', () => {
    expect(formatDelta({ abs: 0.0123, rel: 2 }, 'error_rate')).toBe('+1.23 pp');
    expect(formatDelta({ abs: 0, rel: 0 }, 'error_rate')).toBe('0 pp');
    expect(formatDelta({ abs: 35, rel: 0.35 }, 'p95_ms')).toBe('+35%');
    expect(formatDelta({ abs: -20, rel: -0.2 }, 'p95_ms')).toBe('-20%');
    expect(formatDelta({ abs: 5, rel: Infinity }, 'p95_ms')).toBe('new');
    expect(formatDelta(null, 'p95_ms')).toBe('—');
  });
});

describe('timeline', () => {
  it('builds share, error rate and p95 series per version', () => {
    const s = timelineSeries([
      { t: 60, new_count: 0, new_errors: 0, new_p95_ms: 0, prev_count: 40, prev_errors: 2, prev_p95_ms: 48, other_count: 0 },
      { t: 120, new_count: 10, new_errors: 1, new_p95_ms: 90, prev_count: 30, prev_errors: 0, prev_p95_ms: 50, other_count: 0 },
    ]);
    expect(s.share).toEqual([[60, 0], [120, 0.25]]);
    expect(s.errPrev).toEqual([[60, 0.05], [120, 0]]);
    expect(s.errNew).toEqual([[120, 0.1]]);
    expect(s.p95New).toEqual([[120, 90]]);
    expect(s.reqPrev[0]).toEqual([60, 40 / 60]);
    expect(timelineSeries().share).toEqual([]);
  });
});

describe('list', () => {
  const list = [
    { service: 'checkout', environment: 'production', version: '1.5.0', previous_version: '1.4.2', status: 'in_progress', verdict: 'regression' },
    { service: 'checkout', environment: 'production', version: '1.4.2', previous_version: '1.4.1', status: 'completed', verdict: 'neutral' },
    { service: 'cart', environment: 'staging', version: '2.0.0', previous_version: '1.9.0', status: 'rolled_back', verdict: 'regression' },
  ];
  it('summarizes', () => {
    expect(summarize(list)).toEqual({ total: 3, rollingOut: 1, regressions: 2, rolledBack: 1, services: 2 });
    expect(summarize()).toEqual({ total: 0, rollingOut: 0, regressions: 0, rolledBack: 0, services: 0 });
  });
  it('filters by text', () => {
    expect(filterDeployments(list, 'CART')).toHaveLength(1);
    expect(filterDeployments(list, '1.4.2')).toHaveLength(2);
    expect(filterDeployments(list, '  ')).toHaveLength(3);
  });
  it('builds drill-down links', () => {
    expect(tracesLink('checkout', 'GET /api/cart', 'production')).toBe('/traces?service=checkout&operation=GET+%2Fapi%2Fcart&env=production');
    expect(tracesLink('checkout')).toBe('/traces?service=checkout');
    expect(serviceLink('a b', 'prod')).toBe('/services/a%20b?env=prod');
    expect(serviceLink('cart', '')).toBe('/services/cart');
  });
});

describe('deploymentMarkers', () => {
  it('marks every deployment start, regressions in red, sorted, skipping bad dates', () => {
    const m = deploymentMarkers([
      { started_at: '2026-10-09T13:20:00Z', previous_version: '1.1.0', version: '1.2.0', verdict: 'regression' },
      { started_at: 'garbage', version: 'x' },
      { started_at: '2026-10-09T13:10:00Z', previous_version: '1.0.0', version: '1.1.0', verdict: 'neutral' },
    ]);
    expect(m.map((x) => x.color)).toEqual(['--c5', '--error']);
    expect(m[0].t).toBe(Date.parse('2026-10-09T13:10:00Z') / 1000);
    expect(m[1].label).toContain('1.2.0');
    expect(deploymentMarkers()).toEqual([]);
  });
});
