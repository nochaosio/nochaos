import { describe, expect, it } from 'vitest';
import {
  NdjsonSplitter, activityBuckets, appendAll, adjacentMarker, clock, clusterMarkers, consoleEntries, describeEvent, duration, filtersFromParams, findViewport,
  fmtVital, hasFullSnapshot, rebuildableSnapshot, withoutScripts, initials, markerSeverity, mergeFacets, networkEntries, rateVital, sessionTitle, sessionsQuery, toggleFacet, worstMarkerSeverity,
} from './rum.js';

describe('vitals', () => {
  it('rates like the server', () => {
    expect(rateVital('LCP', 2500)).toBe('good');
    expect(rateVital('LCP', 3000)).toBe('needs-improvement');
    expect(rateVital('CLS', 0.3)).toBe('poor');
    expect(rateVital('NEW', 1e9)).toBe('good');
    expect(rateVital('LCP', null)).toBe('good');
  });
  it('formats scores and durations', () => {
    expect(fmtVital('CLS', 0.1234)).toBe('0.123');
    expect(fmtVital('LCP', 2500)).toBe('2.50 s');
    expect(fmtVital('INP', 180.4)).toBe('180 ms');
    expect(fmtVital('LCP', undefined)).toBe('—');
  });
  it('clocks and durations', () => {
    expect(clock(0)).toBe('00:00');
    expect(clock(65_000)).toBe('01:05');
    expect(clock(3_725_000)).toBe('1:02:05');
    expect(duration(42_000)).toBe('42 s');
    expect(duration(190_000)).toBe('3 min 10 s');
    expect(duration(3_720_000)).toBe('1 h 02 min');
  });
  it('titles sessions', () => {
    expect(sessionTitle({ anonymous: true })).toBe('Anonymous visitor');
    expect(sessionTitle({ user_email: 'ana.ribeiro@x.com' })).toBe('ana.ribeiro@x.com');
    expect(initials({ user_email: 'ana.ribeiro@x.com' })).toBe('AR');
    expect(initials({ anonymous: true })).toBe('?');
  });
});

describe('markers', () => {
  const markers = [{ t: 100, type: 'navigation' }, { t: 110, type: 'console_error' }, { t: 5000, type: 'rage_click' }, { t: 9000, type: 'weird' }];
  it('clusters close markers and keeps the worst severity', () => {
    const clusters = clusterMarkers(markers, 10_000, 100);
    expect(clusters).toHaveLength(3);
    expect(clusters[0].markers).toHaveLength(2);
    expect(clusters[0].severity).toBe('error');
    expect(clusters[2].severity).toBe('neutral');
    expect(clusterMarkers(markers, 10_000, 0)).toHaveLength(4);
    expect(markerSeverity('dead_click')).toBe('warn');
  });
  it('colours a marker count by its worst marker, not as an error by default', () => {
    expect(worstMarkerSeverity([{ type: 'navigation' }])).toBe('info');
    expect(worstMarkerSeverity([{ type: 'navigation' }, { type: 'dead_click' }])).toBe('warn');
    expect(worstMarkerSeverity([{ type: 'slow_page' }, { type: 'network_error' }, { type: 'navigation' }])).toBe('error');
    expect(worstMarkerSeverity([])).toBe('neutral');
  });
  it('finds the adjacent marker with an epsilon', () => {
    expect(adjacentMarker(markers, 100, 'next').t).toBe(5000);
    expect(adjacentMarker(markers, 5000, 'prev').t).toBe(110);
    expect(adjacentMarker(markers, 9000, 'next')).toBeNull();
  });
  it('buckets activity with a square-root intensity', () => {
    const events = [{ timestamp: 1000 }, { timestamp: 1001 }, { timestamp: 1002 }, { timestamp: 1003 }, { timestamp: 5000 }, { timestamp: 99_000 }];
    const b = activityBuckets(events, 1000, 8000, 4);
    expect(b.map((x) => x.count)).toEqual([4, 0, 1, 0]);
    expect(b[2].intensity).toBeCloseTo(0.5);
    expect(activityBuckets([], 0, 0, 3)).toHaveLength(3);
  });
});

describe('rrweb stream', () => {
  it('splits NDJSON across chunk boundaries and skips bad lines', () => {
    const s = new NdjsonSplitter();
    expect(s.push('{"type":4,"timestamp":1}\n{"ty')).toEqual([{ type: 4, timestamp: 1 }]);
    expect(s.push('pe":2,"timestamp":2}\nnot json\n')).toEqual([{ type: 2, timestamp: 2 }]);
    expect(s.push('{"type":3,"timestamp":3}')).toEqual([]);
    expect(s.end()).toEqual([{ type: 3, timestamp: 3 }]);
  });
  it('splits a large chunk line by line, keeping the trailing partial line', () => {
    const s = new NdjsonSplitter();
    const lines = Array.from({ length: 5000 }, (_, i) => JSON.stringify({ type: 3, timestamp: i }));
    const text = lines.join('\n');
    const cut = text.length - 5;
    const first = s.push(text.slice(0, cut));
    expect(first).toHaveLength(4999);
    expect(first[4998]).toEqual({ type: 3, timestamp: 4998 });
    expect(s.push(text.slice(cut))).toEqual([]);
    expect(s.end()).toEqual([{ type: 3, timestamp: 4999 }]);
    expect(s.push('\n\n  \n')).toEqual([]);
  });
  it('appends in place, in order, without spreading large batches', () => {
    const target = [1];
    const out = appendAll(target, [2, 3]);
    expect(out).toBe(target);
    expect(target).toEqual([1, 2, 3]);
    const big = Array.from({ length: 300_000 }, (_, i) => i);
    appendAll(target, big);
    expect(target).toHaveLength(300_003);
    expect(target[300_002]).toBe(299_999);
    expect(appendAll([], [])).toEqual([]);
  });
  it('derives the inspector views', () => {
    const events = [
      { type: 4, timestamp: 1000, data: { href: 'https://a/', width: 800, height: 600 } },
      { type: 2, timestamp: 1001, data: {} },
      { type: 6, timestamp: 1500, data: { plugin: 'rrweb/console@1', payload: { level: 'assert', payload: ['boom', { a: 1 }], trace: ['x.js:1'] } } },
      { type: 6, timestamp: 1600, data: { plugin: 'rrweb/network@1', payload: { requests: [{ method: 'post', url: 'https://api/x', status: 500, start_time: 1600, end_time: 1900 }, { url: 'https://api/y', status: 200 }] } } },
      { type: 3, timestamp: 1700, data: { source: 2 } },
    ];
    expect(hasFullSnapshot(events)).toBe(true);
    expect(findViewport(events)).toEqual({ width: 800, height: 600 });
    const c = consoleEntries(events, 1000);
    expect(c).toEqual([{ id: 'c2', t: 500, level: 'error', text: 'boom {"a":1}', trace: ['x.js:1'] }]);
    const n = networkEntries(events, 1000);
    expect(n).toHaveLength(2);
    expect(n[0]).toMatchObject({ method: 'POST', status: 500, duration_ms: 300, error: true });
    expect(n[1]).toMatchObject({ status: 200, error: false, duration_ms: null });
    expect(describeEvent(events[4])).toBe('Mouse interaction');
    expect(describeEvent({ type: 4, data: { href: 'https://a/' } })).toBe('Meta https://a/');
  });
});

describe('filters in the url', () => {
  it('round-trips facets, toggles and builds the API query', () => {
    let p = new URLSearchParams('q=ana&browser=Chrome&has_errors=true&attr.plan=pro&junk=1');
    expect(filtersFromParams(p)).toEqual({ q: 'ana', browser: ['Chrome'], has_errors: 'true', 'attr.plan': 'pro' });
    p = toggleFacet(p, 'browser', 'Firefox');
    expect(p.getAll('browser')).toEqual(['Chrome', 'Firefox']);
    p = toggleFacet(p, 'browser', 'Chrome');
    expect(p.getAll('browser')).toEqual(['Firefox']);
    const q = new URLSearchParams(sessionsQuery(p, '24h', 'prod', 'cur'));
    expect(q.get('range')).toBe('24h');
    expect(q.get('env')).toBe('prod');
    expect(q.get('browser')).toBe('Firefox');
    expect(q.get('cursor')).toBe('cur');
    expect(q.get('junk')).toBeNull();
    expect(mergeFacets([{ value: 'Chrome', count: 3 }], ['Firefox'])).toEqual([{ value: 'Chrome', count: 3 }, { value: 'Firefox', count: 0 }]);
  });
});

describe('rebuildableSnapshot', () => {
  const snap = (node) => [{ type: 4, timestamp: 1, data: {} }, { type: 2, timestamp: 2, data: { node } }];
  it('accepts a document with an element', () => {
    expect(rebuildableSnapshot(snap({ type: 0, id: 1, childNodes: [{ type: 2, tagName: 'html', id: 2, childNodes: [] }] }))).toBe(true);
  });
  it('refuses an empty document, a non-document root and a missing snapshot', () => {
    expect(rebuildableSnapshot(snap({ type: 0, id: 1, childNodes: [] }))).toBe(false);
    expect(rebuildableSnapshot(snap({ type: 2, tagName: 'div', id: 1, childNodes: [] }))).toBe(false);
    expect(rebuildableSnapshot(snap(null))).toBe(false);
    expect(rebuildableSnapshot([{ type: 3, timestamp: 1, data: {} }])).toBe(false);
  });
});


describe('withoutScripts', () => {
  it('drops recorded scripts from full snapshots and added nodes', () => {
    const full = { type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'html', childNodes: [
      { type: 2, tagName: 'head', childNodes: [{ type: 2, tagName: 'SCRIPT', attributes: { src: '/sdk.js' }, childNodes: [] }, { type: 2, tagName: 'style', childNodes: [] }] },
      { type: 2, tagName: 'body', childNodes: [{ type: 3, textContent: 'hi' }] },
    ] }] } } };
    const head = withoutScripts(full).data.node.childNodes[0].childNodes[0];
    expect(head.childNodes.map((n) => n.tagName)).toEqual(['style']);
    const mut = { type: 3, data: { source: 0, adds: [{ parentId: 1, node: { type: 2, tagName: 'script', childNodes: [] } }, { parentId: 1, node: { type: 2, tagName: 'div', childNodes: [] } }], removes: [] } };
    expect(withoutScripts(mut).data.adds.map((a) => a.node.tagName)).toEqual(['div']);
    const btn = { type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'button', attributes: { id: 'b', onclick: 'go()', class: 'x' }, childNodes: [] },
      { type: 2, tagName: 'a', attributes: { href: 'javascript:void(0)' }, childNodes: [] }, { type: 2, tagName: 'a', attributes: { href: '/ok' }, childNodes: [] }] } } };
    const kids = withoutScripts(btn).data.node.childNodes;
    expect(kids[0].attributes).toEqual({ id: 'b', class: 'x' });
    expect(kids[1].attributes).toEqual({});
    expect(kids[2].attributes).toEqual({ href: '/ok' });
    const attr = { type: 3, data: { source: 0, adds: [], removes: [], attributes: [{ id: 3, attributes: { onmouseover: 'x()', title: 't' } }] } };
    expect(withoutScripts(attr).data.attributes[0].attributes).toEqual({ title: 't' });
    const other = { type: 4, data: { width: 1, height: 2 } };
    expect(withoutScripts(other)).toBe(other);
  });
});
