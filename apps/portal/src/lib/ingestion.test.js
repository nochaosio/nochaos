import { describe, expect, it } from 'vitest';
import { level, overall, poolSegments, projectMonth, pushRate, share, signalRows } from './ingestion.js';

const usage = {
  at: '2026-11-24T12:00:00Z',
  pool: { bytes: 30e9, used_bytes: 0, mode: 'auto', shares: { traces: 11e9, logs: 14e9, events: 5e9 } },
  signals: [
    { signal: 'traces', in_pool: true, today_bytes: 25e9, daily_limit: 27e9, storage_bytes: null, storage_limit: 11e9, items_per_sec: 50, bytes_per_sec: 1000, retention_days: 30, effective_days: 30, stored_per_day: 6e7 },
    { signal: 'logs', in_pool: true, today_bytes: 5e7, daily_limit: 35e9, storage_bytes: 12e9, storage_limit: 14e9, items_per_sec: 9, bytes_per_sec: 100, retention_days: 30 },
    { signal: 'events', in_pool: true, today_bytes: 0, daily_limit: 11e9, storage_bytes: null, storage_limit: 5e9, items_per_sec: 0, bytes_per_sec: 0, retention_days: 30 },
    { signal: 'metrics', in_pool: false, today_bytes: 8e7, daily_limit: 0, storage_bytes: null, storage_limit: 4e9, items_per_sec: 31, bytes_per_sec: 2700, retention_days: 30, blocked: 'metric_frequency' },
  ],
};

describe('ingestion panel model', () => {
  it('measures shares and levels', () => {
    expect(share(5, 10)).toBe(0.5);
    expect(share(null, 10)).toBeNull();
    expect(share(5, 0)).toBeNull();
    expect([level(null), level(0.2), level(0.75), level(0.95)]).toEqual(['idle', 'ok', 'warn', 'crit']);
  });

  it('builds one row per signal with the worst of today and stored', () => {
    const rows = signalRows(usage);
    const by = Object.fromEntries(rows.map((r) => [r.signal, r]));
    expect(by.traces.status).toBe('crit'); // 25 of 27 GB today
    expect(by.logs.status).toBe('warn'); // 12 of 14 GB stored
    expect(by.events.status).toBe('idle'); // nothing flowing
    expect(by.metrics.status).toBe('blocked');
    const flowing = signalRows({ signals: [{ signal: 'metrics', today_bytes: 8e7, daily_limit: 0, storage_bytes: null, storage_limit: 4e9, items_per_sec: 31 }] });
    expect(flowing[0].status).toBe('ok'); // no limit to compare, but data arrives
    expect(by.metrics.today).toBeNull(); // no daily ceiling for metrics
    expect(overall(rows)).toBe('blocked');
  });

  it('draws the pool from the shares, used only when measured', () => {
    const p = poolSegments(usage);
    expect(p.used).toBeNull();
    expect(p.shares.reduce((a, s) => a + s.part, 0)).toBeCloseTo(1);
    expect(poolSegments({ pool: { bytes: 10, used_bytes: 4, shares: {} } }).usedShare).toBe(0.4);
  });

  it('projects the month at the pace so far', () => {
    expect(projectMonth(10e9, new Date('2026-11-16T00:00:00Z'))).toBeCloseTo(20e9, -6); // half of November
    expect(projectMonth(10e9, new Date('2026-11-01T00:30:00Z'))).toBeNull(); // too early to tell
    expect(projectMonth(0, new Date('2026-11-16T00:00:00Z'))).toBeNull();
  });

  it('keeps a short history of the live rate', () => {
    let h = pushRate([], usage);
    h = pushRate(h, usage); // same sample: ignored
    expect(h).toEqual([[Date.parse(usage.at), 3800]]);
    for (let i = 0; i < 50; i++) h = pushRate(h, { ...usage, at: new Date(Date.parse(usage.at) + i * 1000 + 1000).toISOString() });
    expect(h).toHaveLength(40);
  });
});
