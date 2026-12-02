import { describe, expect, it } from 'vitest';
import { arcPath, gaugeShare, isRowsQuery, newPanel, numberOf, pieSlices, SOURCES, thresholdColor, thresholdLines, VIZ } from './boards.js';

describe('dashboard freedom helpers', () => {
  it('offers spans and text sources and the new visualizations', () => {
    expect(SOURCES.map(([k]) => k)).toEqual(['metrics', 'logs', 'spans', 'events', 'text']);
    for (const v of ['stacked', 'gauge', 'pie', 'list']) expect(VIZ.map(([k]) => k)).toContain(v);
  });

  it('colors a value with the highest threshold reached', () => {
    const th = [{ value: 90, color: 'crit' }, { value: 70, color: 'warn' }];
    expect(thresholdColor(50, th)).toBe(null);
    expect(thresholdColor(70, th)).toBe('--warn');
    expect(thresholdColor(95, th)).toBe('--error');
    expect(thresholdColor(null, th)).toBe(null);
    expect(thresholdLines([...th, { value: 1, color: 'pink' }])).toEqual([{ value: 90, color: '--error' }, { value: 70, color: '--warn' }]);
  });

  it('places a gauge between min and max', () => {
    expect(gaugeShare(50)).toBe(0.5);
    expect(gaugeShare(0.25, null, null, 'percentunit')).toBe(0.25);
    expect(gaugeShare(300, 0, 200)).toBe(1);
    expect(gaugeShare(5, 10, 10)).toBe(null);
    expect(gaugeShare(null)).toBe(null);
  });

  it('cuts a pie into 8 slices and Other', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ g0: `s${i}`, a0: 10 - i }));
    const sl = pieSlices({ columns: [{ key: 'g0' }, { key: 'a0', numeric: true }], rows }, 8);
    expect(sl).toHaveLength(9);
    expect(sl[8]).toMatchObject({ name: 'Other', value: 3 });
    expect(sl.reduce((n, s) => n + s.share, 0)).toBeCloseTo(1);
    expect(pieSlices({ columns: [{ key: 'a0', numeric: true }], rows: [] })).toBe(null);
    expect(arcPath(0, Math.PI, 60)).toMatch(/^M 60 60 L 60.000 0.000 A 60 60 0 0 1 60.000 120.000 Z$/);
    expect(arcPath(0, Math.PI * 2, 60)).toMatch(/^M 60 0 A/);
  });

  it('tells a list of rows from aggregations', () => {
    expect(isRowsQuery('message, service FROM logs')).toBe(true);
    expect(isRowsQuery('SELECT * FROM spans')).toBe(true);
    expect(isRowsQuery('count() FROM logs')).toBe(false);
    expect(isRowsQuery('100 * count() / uniq(u) FROM events')).toBe(false);
    expect(isRowsQuery('')).toBe(false);
  });

  it('reads the number of a computed column', () => {
    expect(numberOf({ kind: 'table', columns: [{ key: 'm0', numeric: true }], rows: [{ m0: 42 }] })).toBe(42);
  });

  it('creates text panels with markdown', () => {
    const p = newPanel('text');
    expect(p.viz).toBe('text');
    expect(p.text).toMatch(/^## Notes/);
    expect(newPanel('spans').query).toMatch(/FROM spans/);
  });
});
