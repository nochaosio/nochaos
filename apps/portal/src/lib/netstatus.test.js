import { describe, expect, it } from 'vitest';
import { historyBars, statusCounts, worstOf } from './netstatus.js';

describe('internet status', () => {
  it('takes the worst known status', () => {
    expect(worstOf([{ status: 'operational' }, { status: 'degraded' }, { status: 'unknown' }])).toBe('degraded');
    expect(worstOf([{ status: 'unknown' }])).toBe('unknown');
    expect(worstOf([])).toBe('operational');
    expect(statusCounts([{ status: 'operational' }, { status: 'major_outage' }, { status: 'unknown' }])).toEqual({ operational: 1, problems: 1 });
  });
  it('buckets a day of checks, worst first', () => {
    const now = Date.parse('2026-11-24T12:00:00Z');
    const h = [{ at: '2026-11-24T11:40:00Z', status: 'operational' }, { at: '2026-11-24T11:50:00Z', status: 'partial_outage' }, { at: '2026-11-22T00:00:00Z', status: 'major_outage' }];
    const bars = historyBars(h, 24, now);
    expect(bars).toHaveLength(24);
    expect(bars[23].status).toBe('partial_outage');
    expect(bars[0].status).toBeNull();
  });
});
