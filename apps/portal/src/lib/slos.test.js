import { describe as suite, expect, it } from 'vitest';
import {
  blankForm, budgetAllowance, budgetRange, budgetText, burnKind, burnText, countByState, describe, durationText, filterSlos, parseObjective,
  percent, sliRange, sliText, sortSlos, thresholdsOf, toForm, topAlert, toPayload, validateForm,
} from './slos.js';

const slo = (name, state, extra = {}) => ({
  id: name, name, service: 'checkout', operation: '*', environment: 'production', description: '', sli: 'availability', objective: 0.999, window_days: 30,
  status: state ? { state, error_budget_remaining: 0.5, alerts: [] } : undefined, ...extra,
});

suite('formatting', () => {
  it('percent trims zeros', () => {
    expect(percent(0.999)).toBe('99.9%');
    expect(percent(0.95)).toBe('95%');
    expect(percent(0.9995)).toBe('99.95%');
    expect(percent(null)).toBe('—');
  });
  it('sliText shows one decimal more than the objective and never rounds up to 100%', () => {
    expect(sliText(0.99951, 0.999)).toBe('99.95%');
    expect(sliText(0.999999, 0.999)).toBe('99.99%');
    expect(sliText(0.9, 0.95)).toBe('90%');
    expect(sliText(null, 0.99)).toBe('—');
  });
  it('budgetText handles negative budgets', () => {
    expect(budgetText(0.523)).toBe('52.3%');
    expect(budgetText(-9)).toBe('-900%');
    expect(budgetText(1)).toBe('100%');
    expect(budgetText(0)).toBe('0%');
  });
  it('burnText', () => {
    expect(burnText(0)).toBe('0×');
    expect(burnText(14.4)).toBe('14.4×');
    expect(burnText(0.5)).toBe('0.50×');
    expect(burnText(0.001)).toBe('<0.01×');
    expect(burnText(298.9)).toBe('299×');
    expect(burnText(undefined)).toBe('—');
  });
  it('burnKind colors against thresholds', () => {
    expect(burnKind(20)).toBe('error');
    expect(burnKind(2)).toBe('warn');
    expect(burnKind(0.5)).toBe('');
  });
  it('durationText', () => {
    expect(durationText(null)).toBe('—');
    expect(durationText(0)).toBe('now');
    expect(durationText(30)).toBe('1 min');
    expect(durationText(3 * 3600 + 600)).toBe('3 h 10 min');
    expect(durationText(2 * 86400 + 3600)).toBe('2 d 1 h');
    expect(durationText(86400)).toBe('1 d');
  });
  it('describe says what is promised', () => {
    expect(describe(slo('a'))).toBe('99.9% of requests to checkout succeed over 30 days');
    expect(describe(slo('b', null, { sli: 'latency', latency_threshold_ms: 250, operation: 'POST /orders', objective: 0.99, window_days: 7 })))
      .toBe('99% of requests to checkout POST /orders complete in 250 ms or less over 7 days');
  });
});

suite('list', () => {
  const list = [slo('zeta', 'ok'), slo('alpha', 'ok'), slo('burn', 'breaching'), slo('spent', 'exhausted'), slo('idle', 'no_data'), slo('slow', 'warning')];
  it('sorts the most urgent first, then by name', () => {
    expect(sortSlos(list).map((s) => s.name)).toEqual(['burn', 'spent', 'slow', 'idle', 'alpha', 'zeta']);
  });
  it('filters by state (breaching includes exhausted) and text', () => {
    expect(filterSlos(list, { state: 'breaching' }).map((s) => s.name).sort()).toEqual(['burn', 'spent']);
    expect(filterSlos(list, { q: 'ZET' }).map((s) => s.name)).toEqual(['zeta']);
    expect(filterSlos(list, { q: 'checkout' })).toHaveLength(6);
  });
  it('counts by state', () => {
    expect(countByState(list)).toEqual({ breaching: 1, exhausted: 1, warning: 1, ok: 2, no_data: 1 });
  });
  it('topAlert prefers pages', () => {
    const st = { alerts: [{ name: 'ticket_slow', severity: 'ticket', firing: true }, { name: 'page_slow', severity: 'page', firing: true }, { name: 'page_fast', severity: 'page', firing: false }] };
    expect(topAlert(st).name).toBe('page_slow');
    expect(topAlert({ alerts: [] })).toBeNull();
    expect(thresholdsOf({ alerts: [{ name: 'page_fast', threshold: 3.36 }] })).toEqual({ page_fast: 3.36 });
  });
});

suite('form', () => {
  it('parses objectives as percentages', () => {
    expect(parseObjective('99.9')).toBe(0.999);
    expect(parseObjective('99,95%')).toBe(0.9995);
    expect(parseObjective('abc')).toBeNaN();
    expect(parseObjective('99.123456')).toBeNaN();
  });
  it('round-trips a definition', () => {
    const def = { name: 'x', description: '', environment: 'production', service: 'checkout', operation: 'GET /a', sli: 'latency', latency_threshold_ms: 500, objective: 0.9995, window_days: 28 };
    expect(toPayload(toForm(def))).toEqual(def);
    expect(toPayload({ ...toForm(def), sli: 'availability' }).latency_threshold_ms).toBe(0);
  });
  it('validates', () => {
    const f = { ...blankForm(), environment: 'production', service: 'checkout' };
    expect(validateForm(f)).toMatch(/name/);
    expect(validateForm(f, true)).toBeNull();
    expect(validateForm({ ...f, name: 'a', objective: '100' })).toMatch(/objective/);
    expect(validateForm({ ...f, name: 'a', objective: '40' })).toMatch(/objective/);
    expect(validateForm({ ...f, name: 'a', sli: 'latency', latency_threshold_ms: 300 })).toMatch(/threshold/);
    expect(validateForm({ ...f, name: 'a', service: '' })).toMatch(/service/);
    expect(validateForm({ ...f, name: 'a' })).toBeNull();
  });
  it('budget allowance', () => {
    expect(budgetAllowance(0.999, 30).downtime).toBeCloseTo(43.2 * 60);
    expect(budgetAllowance(1, 30)).toBeNull();
  });
});

suite('chart ranges', () => {
  it('sli range keeps the objective visible and is never squashed', () => {
    const [lo, hi] = sliRange([[1, 0.9995], [2, 0.9999]], 0.999);
    expect(hi).toBe(1);
    expect(lo).toBeLessThan(0.999);
    expect(lo).toBeGreaterThan(0.99);
    expect(sliRange([[1, 0.5]], 0.999)[0]).toBeLessThan(0.5);
    expect(sliRange([], 0.99)[0]).toBeGreaterThanOrEqual(0);
  });
  it('budget range shows overspending', () => {
    expect(budgetRange([[1, 0.5]])).toEqual([0, 1]);
    expect(budgetRange([[1, -2]])[0]).toBeCloseTo(-2.2);
  });
});
