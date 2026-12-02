import { describe, expect, it } from 'vitest';
import { applyOverrides, barsOfTable, boardBody, boardKey, colorVar, deltaPct, duplicatePanel, heatmapOf, movePanelToRow, normalizeBoard, panelFromJSON, panelQueries, placePanel, promToSeries, quickStarts, reduce, removeRow, seriesTable, sortRows, suggestTitle, thresholdVar, withQueries } from './panels.js';

const board = (panels, rows = []) => normalizeBoard({ title: 'B', panels, rows });

describe('panel model', () => {
  it('normalizes old boards: layouts from width, rows and settings present', () => {
    const b = normalizeBoard({ title: 'Old', panels: [{ id: 'a', source: 'logs', viz: 'line', width: 2, query: 'q', row: 'gone' }] });
    expect(b.panels[0].layout).toEqual({ x: 0, y: 0, w: 24, h: 8 });
    expect(b.panels[0].row).toBe('');
    expect(b.rows).toEqual([]);
    expect(b.settings).toEqual({});
  });
  it('keeps width for old readers and drops empty extras on save', () => {
    const body = boardBody(board([{ id: 'a', source: 'logs', viz: 'line', query: 'q', layout: { x: 0, y: 0, w: 6, h: 4 } }]));
    expect(body.panels[0].width).toBe(3);
    expect(body.rows).toBeUndefined();
    expect(body.settings).toBeUndefined();
    expect(boardKey(board([]))).toBe(boardKey(board([])));
  });
  it('reads the old single query as A and mirrors A back', () => {
    expect(panelQueries({ query: 'up', legend: '{{x}}' })).toEqual([{ ref: 'A', query: 'up', legend: '{{x}}' }]);
    const p = withQueries({ id: 'a', formula: 'A / B' }, [{ query: 'x', legend: 'l', hidden: true }, { query: 'y' }]);
    expect(p.query).toBe('x');
    expect(p.legend).toBe('l');
    expect(p.queries.map((q) => q.ref)).toEqual(['A', 'B']);
    expect(withQueries({ id: 'a' }, [{ query: 'x' }]).queries).toBeUndefined();
  });
  it('places, duplicates and moves panels between rows', () => {
    let b = board([{ id: 'a', source: 'logs', viz: 'line', layout: { x: 0, y: 0, w: 12, h: 8 } }], [{ id: 'r', title: 'R' }]);
    b = placePanel(b, { id: 'n', source: 'logs', viz: 'number' });
    expect(b.panels[1].layout).toEqual({ x: 12, y: 0, w: 6, h: 4 });
    b = duplicatePanel(b, 'a');
    expect(b.panels).toHaveLength(3);
    expect(b.panels[2].title).toBe('Panel (copy)');
    expect(b.panels[2].layout).toEqual({ x: 12, y: 4, w: 12, h: 8 });
    b = movePanelToRow(b, 'n', 'r');
    expect(b.panels.find((p) => p.id === 'n')).toMatchObject({ row: 'r', layout: { x: 0, y: 0 } });
    b = removeRow(b, 'r');
    expect(b.rows).toEqual([]);
    expect(b.panels.find((p) => p.id === 'n').row).toBeUndefined();
  });
  it('reads pasted panel JSON', () => {
    const p = panelFromJSON(JSON.stringify({ id: 'x', source: 'logs', viz: 'line', row: 'r', layout: { x: 3, y: 9, w: 6, h: 5 } }));
    expect(p.id).not.toBe('x');
    expect(p.row).toBeUndefined();
    expect(p.layout).toEqual({ w: 6, h: 5 });
    expect(panelFromJSON('nope')).toBeNull();
    expect(panelFromJSON('{"a":1}')).toBeNull();
  });
});

describe('series and values', () => {
  it('reduces and compares', () => {
    const pts = [[1, 2], [2, null], [3, 6]];
    expect(['last', 'avg', 'max', 'min', 'sum', 'first'].map((r) => reduce(pts, r))).toEqual([6, 4, 6, 2, 8, 2]);
    expect(reduce([], 'last')).toBeNull();
    expect(deltaPct(110, 100)).toBeCloseTo(10);
    expect(deltaPct(1, 0)).toBeNull();
  });
  it('shapes PromQL answers, instant ones at time 0', () => {
    const res = [{ metric: { __name__: 'x', service: 'api' }, values: [[10, '1'], [20, 'NaN']] }];
    expect(promToSeries(res, '{{service}}')).toEqual([{ name: 'api', labels: { service: 'api' }, points: [[10, 1]] }]);
    expect(promToSeries([{ metric: { a: '1', b: '2' }, value: [99, '5'] }], '', true)[0]).toMatchObject({ name: '{a="1", b="2"}', points: [[0, 5]] });
  });
  it('applies overrides by name', () => {
    const out = applyOverrides([{ name: 'api', points: [] }, { name: 'web', points: [] }], [{ match: 'api', alias: 'API', color: 'crit' }]);
    expect(out[0]).toMatchObject({ name: 'API', color: '--error', key: 'api' });
    expect(out[1].name).toBe('web');
  });
  it('builds tables, bars and sorts rows', () => {
    const t = seriesTable([{ name: 'a', labels: { svc: 'a' }, points: [[1, 1]] }, { name: 'b', labels: { svc: 'b' }, points: [[1, 3]] }]);
    expect(t.columns.map((c) => c.key)).toEqual(['svc', 'value']);
    expect(t.rows.map((r) => r.svc)).toEqual(['b', 'a']);
    expect(barsOfTable(t).map((b) => b.share)).toEqual([1, 1 / 3]);
    expect(sortRows([{ v: 2 }, { v: null }, { v: 10 }], 'v', 'asc').map((r) => r.v)).toEqual([2, 10, null]);
    expect(sortRows([{ v: 'b' }, { v: 'a10' }, { v: 'a9' }], 'v', 'asc').map((r) => r.v)).toEqual(['a9', 'a10', 'b']);
  });
  it('builds heatmap rows, buckets ordered by their number', () => {
    const h = heatmapOf([{ name: '+Inf', points: [[1, 1]] }, { name: '10', points: [[1, 5], [2, 2]] }, { name: '0.5', points: [[2, 3]] }]);
    expect(h.xs).toEqual([1, 2]);
    expect(h.rows.map((r) => r.name)).toEqual(['+Inf', '10', '0.5']);
    expect(h.rows[1].values).toEqual([5, 2]);
    expect(h.max).toBe(5);
    // Cumulative le buckets become per-bucket counts.
    const c = heatmapOf([{ name: '1', points: [[1, 2]] }, { name: '5', points: [[1, 7]] }, { name: '+Inf', points: [[1, 8]] }]);
    expect(c.rows.map((r) => r.values[0])).toEqual([1, 5, 2]);
    const vm = heatmapOf([{ name: '1.0e+01...1.2e+01', points: [[1, 1]] }, { name: '1.0e+00...1.2e+00', points: [[1, 1]] }]);
    expect(vm.rows.map((r) => r.name)).toEqual(['1.0e+01...1.2e+01', '1.0e+00...1.2e+00']);
  });
  it('maps colors and thresholds to theme variables', () => {
    expect(['ok', 'crit', 'c3', 'bogus'].map(colorVar)).toEqual(['--ok', '--error', '--c3', null]);
    expect(thresholdVar(5, [{ value: 10, color: 'crit' }, { value: 1, color: 'warn' }])).toBe('--warn');
    expect(thresholdVar(0, [{ value: 1, color: 'warn' }])).toBeNull();
  });
  it('suggests titles and quick starts', () => {
    expect(suggestTitle({ source: 'metrics', query: 'sum by (service) (rate(http_requests_total[5m]))' })).toBe('Http requests per second by service');
    expect(suggestTitle({ source: 'logs', query: 'count() FROM logs BY level TIMESERIES' })).toBe('Logs by level');
    const qs = quickStarts({ metrics: ['oop_red_calls_total', 'other_total'], modules: { logs: true } });
    expect(qs.map((q) => q.key)).toEqual(['rps', 'err', 'loglevel', 'logerr']);
    expect(quickStarts({ metrics: ['jobs_total'] })[0].query).toBe('sum(rate(jobs_total[5m]))');
  });
});
