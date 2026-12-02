import { describe, expect, it } from 'vitest';
import { barsOf, EXAMPLES, filterBoards, formatMoney, isTimeseriesQuery, movePanel, newPanel, numberOf, parseTags, promTable } from './boards.js';

describe('boards', () => {
  const list = [
    { title: 'Business overview', description: 'Orders and revenue', tags: ['events'], sources: ['events'] },
    { title: 'Logs health', description: '', tags: ['logs'], sources: ['logs'] },
    { title: 'Service health (PromQL)', description: 'RED', tags: ['apm'], sources: ['metrics'] },
  ];

  it('filters by every word over title, description, tags and sources', () => {
    expect(filterBoards(list, '').length).toBe(3);
    expect(filterBoards(list, 'health').map((d) => d.title)).toEqual(['Logs health', 'Service health (PromQL)']);
    expect(filterBoards(list, 'HEALTH metrics').map((d) => d.title)).toEqual(['Service health (PromQL)']);
    expect(filterBoards(list, 'revenue')).toHaveLength(1);
    expect(filterBoards(list, 'nothing')).toHaveLength(0);
  });

  it('starts a panel with a working example of its source', () => {
    const p = newPanel('logs');
    expect(p.source).toBe('logs');
    expect(p.query).toBe(EXAMPLES.logs[0][1]);
    expect(newPanel('metrics').legend).toBe('{{service_name}}');
    expect(newPanel('events').id).not.toBe(newPanel('events').id);
  });

  it('reads the number of a table or a series', () => {
    expect(numberOf({ kind: 'table', rows: [{ a0: 42 }] })).toBe(42);
    expect(numberOf({ kind: 'table', rows: [] })).toBeNull();
    expect(numberOf({ kind: 'timeseries', series: [{ points: [[1, 3], [2, 5], [3, NaN]] }] })).toBe(5);
    expect(numberOf(null)).toBeNull();
  });

  it('knows a time series query', () => {
    expect(isTimeseriesQuery('count() FROM logs timeseries 5m')).toBe(true);
    expect(isTimeseriesQuery('count() FROM logs BY level')).toBe(false);
  });

  it('turns an instant vector into a sorted table with the legend labels', () => {
    const t = promTable([
      { metric: { __name__: 'x', service_name: 'a', env: 'p' }, value: [1, '2'] },
      { metric: { __name__: 'x', service_name: 'b', env: 'p' }, value: [1, '9'] },
    ], '{{service_name}}');
    expect(t.columns.map((c) => c.key)).toEqual(['service_name', 'value']);
    expect(t.rows.map((r) => r.service_name)).toEqual(['b', 'a']);
    expect(promTable([{ metric: { a: '1', b: '2' }, value: [1, '1'] }]).columns.map((c) => c.key)).toEqual(['a', 'b', 'value']);
  });

  it('draws bars from a grouped table', () => {
    const bars = barsOf({ columns: [{ key: 'g0', label: 'country' }, { key: 'a0', label: 'sum', numeric: true }], rows: [{ g0: 'BR', a0: 10 }, { g0: 'US', a0: 5 }, { g0: 'X', a0: null }] });
    expect(bars).toEqual([{ name: 'BR', value: 10, share: 1 }, { name: 'US', value: 5, share: 0.5 }]);
    expect(barsOf({ columns: [{ key: 'a0', numeric: true }], rows: [] })).toBeNull();
  });

  it('moves panels and parses tags', () => {
    expect(movePanel([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(movePanel([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(parseTags('Team, prod  prod,,X')).toEqual(['team', 'prod', 'x']);
    expect(formatMoney(85779.75)).toBe('85.8k');
    expect(formatMoney(null)).toBe('—');
  });
});
