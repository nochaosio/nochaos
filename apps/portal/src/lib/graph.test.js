import { describe, expect, it } from 'vitest';
import {
  adjacency, clampZoom, edgeColor, egoGraph, edgeKey, edgePath, edgeSeries, edgeWidth, errorLevel, filterGraph, fitScale,
  focusOptions, healthColor, isDashed, layout, neighbors, sortRows, summarize, truncate, wheelFactor, zoomAt, pinchView, fitChars, NAME_CHARS, LINE_CHARS, NODE_W, TEXT_X, TEXT_RIGHT } from './graph.js';

const nodes = (...names) => names.map((service) => ({ service }));

describe('service map layout', () => {
  it('puts callers left of callees', () => {
    const { pos } = layout(nodes('frontend', 'cart', 'redis'), [{ from: 'frontend', to: 'cart' }, { from: 'cart', to: 'redis' }]);
    expect(pos.get('frontend').x).toBeLessThan(pos.get('cart').x);
    expect(pos.get('cart').x).toBeLessThan(pos.get('redis').x);
  });
  it('places a node at its longest path depth', () => {
    const { pos } = layout(nodes('a', 'b', 'c'), [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }]);
    expect(pos.get('c').x).toBeGreaterThan(pos.get('b').x);
  });
  it('survives cycles, self-loops and unknown nodes', () => {
    const { pos, width, height } = layout(nodes('a', 'b'), [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'a' }, { from: 'x', to: 'a' }]);
    expect(pos.size).toBe(2);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
  });
  it('accepts the service graph shape (id, source, target)', () => {
    const { pos } = layout([{ id: 'user' }, { id: 'frontend' }], [{ source: 'user', target: 'frontend' }]);
    expect(pos.get('user').x).toBeLessThan(pos.get('frontend').x);
  });
  it('orders a column by the rows of its callers (fewer crossings)', () => {
    const ns = [{ id: 'a' }, { id: 'b' }, { id: 'za' }, { id: 'ab' }];
    // a (row 0) calls za, b (row 1) calls ab: alphabetical order would cross them.
    const { pos } = layout(ns, [{ source: 'a', target: 'za' }, { source: 'b', target: 'ab' }]);
    expect(pos.get('za').y).toBeLessThan(pos.get('ab').y);
  });
  it('handles an empty graph', () => {
    const { pos, width, height } = layout([], []);
    expect(pos.size).toBe(0);
    expect(width).toBeGreaterThanOrEqual(0);
    expect(height).toBeGreaterThan(0);
  });
});

describe('edge drawing', () => {
  it('draws forward, back and self edges', () => {
    expect(edgePath({ x: 0, y: 0 }, { x: 400, y: 100 })).toMatch(new RegExp(`^M${NODE_W},36 C`));
    expect(edgePath({ x: 400, y: 0 }, { x: 0, y: 0 })).toContain(' S');
    expect(edgePath({ x: 0, y: 0 }, { x: 0, y: 0 }, { self: true })).toMatch(new RegExp(`^M${NODE_W},26`));
  });
  it('scales width by throughput within bounds', () => {
    expect(edgeWidth(0, 10)).toBe(1.25);
    expect(edgeWidth(10, 0)).toBe(1.25);
    expect(edgeWidth(10, 10)).toBe(6);
    expect(edgeWidth(20, 10)).toBe(6);
    expect(edgeWidth(2.5, 10)).toBeCloseTo(1.25 + 4.75 * 0.5);
  });
  it('colors by error rate with the health thresholds', () => {
    expect(errorLevel(0)).toBe('ok');
    expect(errorLevel(0.01)).toBe('warn');
    expect(errorLevel(0.05)).toBe('error');
    expect(edgeColor(0)).toBe('var(--text-3)');
    expect(edgeColor(0.2)).toBe('var(--error)');
    expect(healthColor('warn')).toBe('var(--warn)');
    expect(healthColor('unknown')).toBe('var(--border-strong)');
  });
  it('dashes messaging, virtual and entry edges only', () => {
    expect(isDashed('messaging_system')).toBe(true);
    expect(isDashed('virtual_node')).toBe(true);
    expect(isDashed('user')).toBe(true);
    expect(isDashed('rpc')).toBe(false);
    expect(isDashed('database')).toBe(false);
  });
});

const G = {
  nodes: [
    { id: 'user', name: 'user', kind: 'user', calls_in: 0, calls_out: 10 },
    { id: 'frontend', name: 'frontend', kind: 'service', calls_in: 10, calls_out: 8, health: 'ok' },
    { id: 'checkout', name: 'checkout', kind: 'service', calls_in: 5, calls_out: 6, health: 'error' },
    { id: 'pg', name: 'pg', kind: 'database', calls_in: 6, calls_out: 0 },
    { id: 'payments-api', name: 'payments-api', kind: 'external', calls_in: 3, calls_out: 0 },
  ],
  edges: [
    { source: 'user', target: 'frontend', connection_type: 'user', calls: 10 },
    { source: 'frontend', target: 'checkout', connection_type: 'rpc', calls: 5 },
    { source: 'frontend', target: 'pg', connection_type: 'database', calls: 3 },
    { source: 'checkout', target: 'pg', connection_type: 'database', calls: 6 },
    { source: 'checkout', target: 'payments-api', connection_type: 'virtual_node', calls: 3 },
  ],
};

describe('graph helpers', () => {
  it('hides external peers and databases with their edges, never the focus', () => {
    const f = filterGraph(G.nodes, G.edges, { hideExternal: true, hideDatabases: true });
    expect(f.nodes.map((n) => n.id)).toEqual(['user', 'frontend', 'checkout']);
    expect(f.edges).toHaveLength(2);
    expect(filterGraph(G.nodes, G.edges, { hideDatabases: true, keep: 'pg' }).nodes).toHaveLength(5);
    expect(filterGraph(G.nodes, G.edges).edges).toBe(G.edges);
  });
  it('lists inbound and outbound dependencies busiest first', () => {
    const { inbound, outbound } = neighbors(G.edges, 'checkout');
    expect(inbound.map((e) => e.source)).toEqual(['frontend']);
    expect(outbound.map((e) => e.target)).toEqual(['pg', 'payments-api']);
  });
  it('finds what touches a node', () => {
    const a = adjacency(G.edges, 'pg');
    expect([...a.nodes].sort()).toEqual(['checkout', 'frontend', 'pg']);
    expect(a.edges.has(edgeKey(G.edges[3]))).toBe(true);
    expect(a.edges.has(edgeKey(G.edges[0]))).toBe(false);
  });
  it('keys edges without separator collisions', () => {
    expect(edgeKey({ source: 'a|b', target: 'c', connection_type: 'rpc' })).not.toBe(edgeKey({ source: 'a', target: 'b|c', connection_type: 'rpc' }));
  });
  it('sorts numbers and strings in both directions', () => {
    expect(sortRows(G.edges, ['calls', -1])[0].calls).toBe(10);
    expect(sortRows(G.edges, ['calls', 1])[0].calls).toBe(3);
    expect(sortRows(G.edges, ['source', 1])[0].source).toBe('checkout');
    expect(sortRows([{ v: undefined }, { v: 2 }], ['v', -1])[0].v).toBe(2);
  });
  it('offers only services as focus, busiest first', () => {
    expect(focusOptions(G.nodes)).toEqual(['frontend', 'checkout']);
  });
  it('summarizes the KPI row', () => {
    const s = summarize(G.nodes, { calls: 100, errors: 5 }, 50);
    expect(s).toEqual({ services: 2, unhealthy: 1, calls: 100, rps: 2, errorRate: 0.05 });
    expect(summarize([], null, 0)).toEqual({ services: 0, unhealthy: 0, calls: 0, rps: 0, errorRate: 0 });
  });
  it('fits and clamps the zoom', () => {
    expect(fitScale(2000, 500, 1000, 1000)).toBe(0.5);
    expect(fitScale(100, 100, 1000, 1000)).toBe(1);
    expect(fitScale(0, 0, 1000, 1000)).toBe(1);
    expect(clampZoom(5)).toBe(2);
    expect(clampZoom(0.01)).toBe(0.2);
  });
  it('truncates long names and builds chart series', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 4)).toBe('abc');
    // The node's name line holds NAME_CHARS characters of 13 px mono in its text area.
    expect(NAME_CHARS * 13 * 0.62).toBeLessThanOrEqual(NODE_W - TEXT_X - TEXT_RIGHT);
    expect(truncate('nochaos-platform-healthcheck', NAME_CHARS).length).toBe(NAME_CHARS);
    expect(LINE_CHARS * 11 * 0.62).toBeLessThanOrEqual(NODE_W - TEXT_X - TEXT_RIGHT);
    expect(truncate('p95 4.8 ms, 1 in, 1 out', LINE_CHARS)).toBe('p95 4.8 ms, 1 in, 1 out');
    expect(fitChars(100, 10)).toBe(16);
    const s = edgeSeries([{ t: 60, rps: 1, errors: 2, error_rate: 0.5, client_p95_ms: 30, server_p95_ms: 20 }]);
    expect(s.clientP95).toEqual([[60, 30]]);
    expect(s.serverP95).toEqual([[60, 20]]);
    expect(edgeSeries().rps).toEqual([]);
  });
});

describe('egoGraph', () => {
  const nodes = [
    { id: 'checkout', kind: 'service' }, { id: 'frontend', kind: 'service' }, { id: 'payment', kind: 'service' },
    { id: 'orders', kind: 'database' }, { id: 'user', kind: 'user' },
  ];
  const edges = [
    { source: 'frontend', target: 'checkout', calls: 10 },
    { source: 'user', target: 'checkout', calls: 3 },
    { source: 'checkout', target: 'payment', calls: 5 },
    { source: 'checkout', target: 'orders', calls: 9 },
    { source: 'frontend', target: 'payment', calls: 99 }, // between neighbours: not level 1
    { source: 'checkout', target: 'checkout', calls: 1 },
  ];

  it('keeps only the calls touching the service, busiest first', () => {
    const g = egoGraph(nodes, edges, 'checkout');
    expect(g.self.id).toBe('checkout');
    expect(g.callers.map((c) => c.node.id)).toEqual(['frontend', 'user']);
    expect(g.callees.map((c) => c.node.id)).toEqual(['orders', 'payment']);
    expect(g.selfCalls.calls).toBe(1);
  });

  it('merges several edges to the same peer', () => {
    const g = egoGraph(nodes, [
      { source: 'checkout', target: 'payment', connection_type: 'rpc', calls: 90, errors: 9, rps: 1.5, error_rate: 0.1 },
      { source: 'checkout', target: 'payment', connection_type: 'messaging_system', calls: 10, errors: 10, rps: 0.5, error_rate: 1 },
    ], 'checkout');
    expect(g.callees).toHaveLength(1);
    const e = g.callees[0].edge;
    expect(e.calls).toBe(100);
    expect(e.rps).toBe(2);
    expect(e.error_rate).toBeCloseTo(0.19);
    expect(e.types).toEqual(['rpc', 'messaging_system']);
  });

  it('copes with unknown peers and empty input', () => {
    const g = egoGraph([], [{ source: 'ghost', target: 'a', calls: 1 }], 'a');
    expect(g.self).toBeNull();
    expect(g.callers[0].node).toEqual({ id: 'ghost', name: 'ghost', kind: 'service' });
    expect(egoGraph(null, null, 'a')).toEqual({ self: null, callers: [], callees: [], selfCalls: null });
  });
});

describe('pinchView', () => {
  const v = { k: 1, x: 0, y: 0 };
  it('zooms around the fingers and follows their midpoint', () => {
    expect(pinchView(v, { x: 100, y: 100 }, 100, { x: 100, y: 100 }, 200)).toEqual({ k: 2, x: -100, y: -100 });
    expect(pinchView(v, { x: 100, y: 100 }, 100, { x: 130, y: 90 }, 100)).toEqual({ k: 1, x: 30, y: -10 });
  });
  it('clamps and ignores a zero distance', () => {
    expect(pinchView(v, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 1000).k).toBe(2);
    expect(pinchView(v, { x: 0, y: 0 }, 0, { x: 0, y: 0 }, 50)).toBe(v);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor still', () => {
    const v = zoomAt({ k: 1, x: 10, y: 20 }, 2, 110, 120);
    // canvas point (110, 120) was graph point (100, 100) before and must still be
    expect(((110 - v.x) / v.k)).toBe(100);
    expect(((120 - v.y) / v.k)).toBe(100);
    expect(v.k).toBe(2);
  });
  it('stops at the zoom limits and returns the same view there', () => {
    const max = { k: 2, x: 0, y: 0 };
    expect(zoomAt(max, 1.5, 50, 50)).toBe(max);
    expect(zoomAt({ k: 0.25, x: 0, y: 0 }, 0.1, 0, 0).k).toBe(0.2);
  });
  it('can zoom out as far as the fit of a large map, never jumping in', () => {
    const fit = { k: 0.1, x: 0, y: 0 };
    expect(zoomAt(fit, 0.8, 0, 0, 0.1)).toBe(fit);
    expect(zoomAt(fit, 1.25, 0, 0, 0.1).k).toBeCloseTo(0.125, 10);
    expect(clampZoom(0.01, 0.1)).toBe(0.1);
  });
});

describe('wheelFactor', () => {
  it('zooms in on wheel up, out on wheel down, symmetrically', () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    expect(wheelFactor(-100) * wheelFactor(100)).toBeCloseTo(1, 10);
  });
  it('treats line and page deltas like pixels and caps one event at 2x', () => {
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48), 10);
    expect(wheelFactor(-1, 2)).toBeLessThanOrEqual(2);
    expect(wheelFactor(-100000)).toBeLessThanOrEqual(2);
  });
});

