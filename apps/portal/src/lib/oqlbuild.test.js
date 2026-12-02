import { describe, expect, it } from 'vitest';
import { buildOQL, newBuilder, oqlTitle, parseOQL } from './oqlbuild.js';

describe('OQL builder', () => {
  it('builds aggregations, conditions, groups and time series', () => {
    const b = { source: 'logs', aggs: [{ fn: 'count', field: '', alias: '' }], where: [{ field: 'level', op: '=', value: 'error' }, { field: 'message', op: '~', value: "can't" }], by: ['service'], timeseries: true, step: '5m', limit: '' };
    expect(buildOQL(b)).toBe("count() FROM logs WHERE level = 'error' AND message ~ 'can\\'t' BY service TIMESERIES 5m");
  });
  it('keeps numbers and booleans bare and adds LIMIT to tables', () => {
    const b = { source: 'spans', aggs: [{ fn: 'p95', field: 'duration', alias: 'p95 ms' }], where: [{ field: 'duration', op: '>', value: '100' }, { field: 'error', op: '=', value: 'true' }], by: [], timeseries: false, limit: '10' };
    expect(buildOQL(b)).toBe('p95(duration) AS "p95 ms" FROM spans WHERE duration > 100 AND error = true LIMIT 10');
  });
  it('needs a field for every aggregation but count', () => {
    expect(buildOQL({ ...newBuilder('events'), aggs: [{ fn: 'sum', field: '' }] })).toBe('');
    expect(buildOQL(newBuilder('events'))).toBe('count() FROM events TIMESERIES');
  });
  it('parses back what it builds', () => {
    const cases = [
      { source: 'logs', aggs: [{ fn: 'count', field: '', alias: '' }], where: [{ field: 'level', op: '=', value: 'error' }], by: ['service'], timeseries: true, step: '', limit: '' },
      { source: 'events', aggs: [{ fn: 'sum', field: 'amount', alias: 'revenue' }, { fn: 'count', field: '', alias: '' }], where: [{ field: 'type', op: '=', value: 'checkout.completed' }], by: ['country'], timeseries: false, step: '', limit: '10' },
      { source: 'spans', aggs: [{ fn: 'p95', field: 'duration', alias: '' }], where: [{ field: 'kind', op: '=', value: 'server' }, { field: 'duration', op: '>=', value: '10' }], by: [], timeseries: true, step: '1h', limit: '' },
    ];
    for (const b of cases) expect(parseOQL(buildOQL(b))).toEqual(b);
  });
  it('reads SELECT, FACET and a trailing semicolon', () => {
    expect(parseOQL("SELECT count() FROM logs WHERE level = 'warn' FACET service;")?.by).toEqual(['service']);
  });
  it('leaves what it cannot show to the code editor', () => {
    expect(parseOQL("count() FROM logs WHERE level IN ('a', 'b')")).toBeNull();
    expect(parseOQL('sum(amount) / count() FROM events')).toBeNull();
    expect(parseOQL("count() FROM logs WHERE a = 'x' OR b = 'y'")).toBeNull();
    expect(parseOQL('message, service FROM logs')).toBeNull();
    expect(parseOQL('count() FROM metrics')).toBeNull();
  });
  it('suggests a title', () => {
    expect(oqlTitle(parseOQL("count() FROM logs WHERE level = 'error' BY service TIMESERIES"))).toBe('Logs (level is error) by service');
    expect(oqlTitle(parseOQL('sum(amount) AS revenue FROM events BY country'))).toBe('Revenue by country');
  });
});
