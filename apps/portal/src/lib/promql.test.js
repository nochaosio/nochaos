import { describe, expect, it } from 'vitest';
import { builderFor, buildPromQL, builderLegend, metricKind, parsePromQL, promTitle } from './promql.js';

describe('PromQL builder', () => {
  it('builds rate, aggregation and by', () => {
    const b = { metric: 'http_requests_total', filters: [{ label: 'job', op: '=', value: 'api' }, { label: 'code', op: '=~', value: '5..' }], fn: 'rate', window: '5m', agg: 'sum', by: ['service'] };
    expect(buildPromQL(b)).toBe('sum by (service) (rate(http_requests_total{job="api", code=~"5.."}[5m]))');
    expect(builderLegend(b)).toBe('{{service}}');
  });
  it('builds quantiles of histograms', () => {
    const b = { ...builderFor('http_duration_seconds_bucket'), by: ['route'] };
    expect(buildPromQL(b)).toBe('histogram_quantile(0.95, sum by (route, le, vmrange) (rate(http_duration_seconds_bucket[5m])))');
  });
  it('builds a raw selector and escapes values', () => {
    expect(buildPromQL({ metric: 'up', filters: [{ label: 'a', op: '!=', value: 'x"y' }], fn: '', agg: '' })).toBe('up{a!="x\\"y"}');
    expect(buildPromQL({ metric: '' })).toBe('');
    expect(buildPromQL({ metric: 'bad name' })).toBe('');
  });
  it('knows counters, gauges and histograms', () => {
    expect(['a_total', 'a_bucket', 'a_ratio'].map(metricKind)).toEqual(['counter', 'histogram', 'gauge']);
    expect(builderFor('cpu_ratio').fn).toBe('');
  });
  it('parses back what it builds', () => {
    const cases = [
      { metric: 'http_requests_total', filters: [{ label: 'job', op: '=', value: 'api' }], fn: 'rate', window: '5m', agg: 'sum', by: ['service', 'route'] },
      { metric: 'mem_bytes', filters: [], fn: '', window: '5m', agg: 'max', by: [] },
      { metric: 'lat_bucket', filters: [{ label: 'k', op: '!~', value: 'x|y' }], fn: 'rate', window: '1m', agg: 'p99', by: ['svc'] },
      { metric: 'up', filters: [], fn: '', window: '5m', agg: '', by: [] },
      { metric: 'c_total', filters: [], fn: 'increase', window: '1h', agg: 'count', by: [] },
    ];
    for (const b of cases) expect(parsePromQL(buildPromQL(b))).toEqual(b);
  });
  it('leaves other PromQL to the code editor', () => {
    expect(parsePromQL('sum(a) / sum(b)')).toBeNull();
    expect(parsePromQL('topk(5, x)')).toBeNull();
    expect(parsePromQL('')).toBeNull();
  });
  it('suggests a title', () => {
    expect(promTitle({ metric: 'http_requests_total', fn: 'rate', agg: 'sum', by: ['service'] })).toBe('Http requests per second by service');
    expect(promTitle({ metric: 'lat_bucket', fn: 'rate', agg: 'p95', by: [] })).toBe('P95 lat');
  });
});
