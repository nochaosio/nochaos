import { describe, expect, it } from 'vitest';
import { addFieldFilter, buildSelector, fieldFilter, fieldStats, gridArea, lastValues, pushHistory, toCsv, toggleLevel } from './explore.js';

describe('field filters', () => {
  it('writes LogsQL exact filters, quoted and escaped', () => {
    expect(fieldFilter('service.name', 'checkout')).toBe('service.name:="checkout"');
    expect(fieldFilter('service.name', 'a"b', true)).toBe('-service.name:="a\\"b"');
    expect(fieldFilter('weird key', 'x')).toBe('"weird key":="x"');
  });
  it('adds to the query, keeps one copy and swaps the opposite', () => {
    expect(addFieldFilter('*', 'service.name', 'api')).toBe('service.name:="api"');
    expect(addFieldFilter('error', 'service.name', 'api')).toBe('error AND service.name:="api"');
    const once = addFieldFilter('error', 'service.name', 'api');
    expect(addFieldFilter(once, 'service.name', 'api')).toBe(once);
    expect(addFieldFilter(once, 'service.name', 'api', true)).toBe('error AND -service.name:="api"');
    expect(addFieldFilter('service.name:="api"', 'service.name', 'api', true)).toBe('-service.name:="api"');
  });
  it('keeps working with the level chips', () => {
    const q = addFieldFilter(toggleLevel('*', 'error'), 'host.name', 'h1');
    expect(toggleLevel(q, 'error')).toBe('host.name:="h1"');
  });
});

describe('fieldStats', () => {
  const rows = [
    { _msg: 'a', _time: '1', 'service.name': 'api', severity_text: 'ERROR', trace_id: 't1' },
    { _msg: 'b', _time: '2', 'service.name': 'api', severity_text: 'INFO', trace_id: 't2' },
    { _msg: 'c', _time: '3', 'service.name': 'web', severity_text: 'INFO', trace_id: 't3' },
  ];
  it('counts top values, skips ids and orders known fields first', () => {
    const s = fieldStats(rows);
    expect(s.map((x) => x.field)).toEqual(['service.name', 'severity_text']);
    expect(s[0].values).toEqual([['api', 2], ['web', 1]]);
    expect(s[0].total).toBe(3);
  });
  it('drops fields where every line is different', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ req: `r${i}`, svc: 'a' }));
    expect(fieldStats(many).map((x) => x.field)).toEqual(['svc']);
  });
});

describe('pushHistory', () => {
  it('puts the newest first without duplicates and caps the list', () => {
    expect(pushHistory(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(pushHistory(['a'], '*')).toEqual(['a']);
    expect(pushHistory(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });
});

describe('buildSelector', () => {
  it('builds selectors like the Grafana metrics browser', () => {
    expect(buildSelector('up')).toBe('up');
    expect(buildSelector('up', { job: ['api'] })).toBe('up{job="api"}');
    expect(buildSelector('up', { job: ['a.b', 'c'], env: ['prod'] })).toBe('up{env="prod", job=~"a\\\\.b|c"}');
    expect(buildSelector('', { job: ['x'] })).toBe('{job="x"}');
    expect(buildSelector('', {})).toBe('{}');
  });
});

describe('lastValues', () => {
  it('takes the last finite point of each series, biggest first', () => {
    const s = [{ name: 'a', points: [[1, 1], [2, null]] }, { name: 'b', points: [[1, 5], [2, 7]] }, { name: 'c', points: [] }];
    expect(lastValues(s)).toEqual([{ name: 'b', value: 7, t: 2 }, { name: 'a', value: 1, t: 1 }, { name: 'c', value: null, t: null }]);
  });
});

describe('toCsv', () => {
  it('unions the columns and quotes what needs quoting', () => {
    expect(toCsv([{ a: 1, b: 'x,y' }, { a: 2, c: 'say "hi"' }])).toBe('a,b,c\n1,"x,y",\n2,,"say ""hi"""');
  });
});

describe('gridArea', () => {
  it('maps the Grafana grid to CSS grid', () => {
    expect(gridArea({ gridPos: { w: 12, h: 8 } })).toEqual({ gridColumn: 'span 12', minHeight: 224 });
    expect(gridArea({})).toEqual({ gridColumn: 'span 24', minHeight: 224 });
  });
});
