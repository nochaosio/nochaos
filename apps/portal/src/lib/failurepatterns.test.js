import { describe, expect, it } from 'vitest';
import {
  attemptBars, breakerFacts, chainHops, confidenceExplain, confidenceKind, durationText, filterPatterns, kindLabel, kpis,
  mapLink, minuteSeries, rangeMs, statusOf, timelineLanes, timelineTicks, tracesLink,
} from './failurepatterns.js';

const p = (o) => ({ id: 'x', kind: 'retry_storm', caller: 'checkout', callee: 'payment', operation: 'POST /charge', status: 'active', stale: false,
  started_at: '2026-10-09T10:00:00Z', last_seen: '2026-10-09T10:05:00Z', ended_at: null, summary: '', chain: [], ...o });

describe('labels', () => {
  it('names kinds and confidence', () => {
    expect(kindLabel('circuit_breaker')).toBe('Circuit breaker');
    expect(kindLabel('')).toBe('—');
    expect(confidenceKind('confirmed')).toBe('ok');
    expect(confidenceKind('suspected')).toBe('warn');
  });
  it('explains what the confidence rests on', () => {
    expect(confidenceExplain('circuit_breaker', 'confirmed')).toContain('circuit_breaker.state');
    expect(confidenceExplain('circuit_breaker', 'suspected')).toContain('does not prove');
    expect(confidenceExplain('retry_storm', 'likely')).toContain('http.request.resend_count');
    expect(confidenceExplain('nope', 'x')).toContain('Advisory');
  });
  it('tells stale rows from active ones', () => {
    expect(statusOf(p({}))).toBe('active');
    expect(statusOf(p({ stale: true }))).toBe('stale');
    expect(statusOf(p({ status: 'resolved' }))).toBe('resolved');
  });
  it('formats durations', () => {
    expect(durationText(45)).toBe('45 s');
    expect(durationText(600)).toBe('10 min');
    expect(durationText(7500)).toBe('2 h 5 min');
    expect(durationText(7200)).toBe('2 h');
    expect(durationText(-3)).toBe('0 s');
    expect(durationText(undefined)).toBe('0 s');
  });
  it('knows range lengths', () => {
    expect(rangeMs('6h')).toBe(6 * 3600e3);
    expect(rangeMs('bogus')).toBe(3600e3);
  });
});

describe('filterPatterns', () => {
  const rows = [p({ id: 'a' }), p({ id: 'b', kind: 'cascade', caller: 'frontend', callee: 'checkout', chain: ['payment', 'checkout', 'frontend'] })];
  it('matches caller, callee and cascade chain', () => {
    expect(filterPatterns(rows, '').length).toBe(2);
    expect(filterPatterns(rows, 'FRONT').map((r) => r.id)).toEqual(['b']);
    expect(filterPatterns(rows, 'payment').map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('timelineLanes', () => {
  const from = Date.parse('2026-10-09T09:00:00Z');
  const to = Date.parse('2026-10-09T11:00:00Z');
  it('places bars proportionally, one lane per edge, newest lane first', () => {
    const rows = [
      p({ id: 'a' }),
      p({ id: 'b', started_at: '2026-10-09T10:30:00Z', last_seen: '2026-10-09T10:31:00Z', status: 'resolved', ended_at: '2026-10-09T10:31:00Z' }),
      p({ id: 'c', caller: 'frontend', callee: 'checkout', started_at: '2026-10-09T09:30:00Z', last_seen: '2026-10-09T09:31:00Z' }),
    ];
    const { lanes, hidden } = timelineLanes(rows, from, to);
    expect(hidden).toBe(0);
    expect(lanes.map((l) => l.key)).toEqual(['checkout → payment', 'frontend → checkout']);
    const a = lanes[0].bars.find((b) => b.id === 'a');
    expect(a.left).toBeCloseTo(50);
    expect(a.width).toBeCloseTo((5 / 120) * 100);
    expect(lanes[0].bars.find((b) => b.id === 'b').status).toBe('resolved');
  });
  it('clips to the range, keeps tiny bars visible and caps the lanes', () => {
    const rows = [p({ id: 'old', started_at: '2026-10-09T08:00:00Z', last_seen: '2026-10-09T09:30:00Z' }), p({ id: 'blip', caller: 'x', last_seen: '2026-10-09T10:00:00Z' })];
    const { lanes } = timelineLanes(rows, from, to);
    const old = lanes.flatMap((l) => l.bars).find((b) => b.id === 'old');
    expect(old.left).toBe(0);
    expect(old.width).toBeCloseTo(25);
    expect(lanes.flatMap((l) => l.bars).find((b) => b.id === 'blip').width).toBe(0.6);
    const many = Array.from({ length: 20 }, (_, i) => p({ id: `m${i}`, caller: `svc${i}` }));
    expect(timelineLanes(many, from, to, 12).hidden).toBe(8);
    expect(timelineLanes([p({ started_at: 'garbage' })], from, to).lanes).toEqual([]);
  });
  it('puts overlapping episodes of one edge on separate tracks', () => {
    const rows = [
      p({ id: 's', kind: 'retry_storm' }),
      p({ id: 'b', kind: 'circuit_breaker', started_at: '2026-10-09T10:02:00Z', last_seen: '2026-10-09T10:06:00Z' }),
      p({ id: 'later', started_at: '2026-10-09T10:20:00Z', last_seen: '2026-10-09T10:21:00Z' }),
    ];
    const [lane] = timelineLanes(rows, from, to).lanes;
    expect(lane.tracks).toBe(2);
    expect(Object.fromEntries(lane.bars.map((b) => [b.id, b.track]))).toEqual({ s: 0, b: 1, later: 0 });
  });
  it('keeps every kind on its own rows whatever the arrival order', () => {
    // Two cycles of the same incident: storms (GET and POST overlap), a breaker and a cascade, listed in a different order each time.
    const at = (m) => `2026-10-09T10:${String(m).padStart(2, '0')}:00Z`;
    const cycle = (m, ids) => ({
      cascade: p({ id: `${ids}c`, kind: 'cascade', started_at: at(m), last_seen: at(m + 4) }),
      get: p({ id: `${ids}g`, kind: 'retry_storm', started_at: at(m), last_seen: at(m + 4) }),
      post: p({ id: `${ids}p`, kind: 'retry_storm', started_at: at(m), last_seen: at(m + 4) }),
      breaker: p({ id: `${ids}b`, kind: 'circuit_breaker', started_at: at(m + 2), last_seen: at(m + 3) }),
    });
    const a = cycle(0, '1');
    const b = cycle(20, '2');
    const [lane] = timelineLanes([a.cascade, a.get, a.post, a.breaker, b.breaker, b.post, b.cascade, b.get], from, to).lanes;
    const rowsOf = (kind) => [...new Set(lane.bars.filter((x) => x.kind === kind).map((x) => x.track))].sort();
    expect(rowsOf('retry_storm')).toEqual([0, 1]);
    expect(rowsOf('circuit_breaker')).toEqual([2]);
    expect(rowsOf('cascade')).toEqual([3]);
    expect(lane.tracks).toBe(4);
  });
  it('ticks evenly', () => {
    expect(timelineTicks(0, 60, 6)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });
});

describe('evidence shaping', () => {
  it('turns the attempt distribution into bars', () => {
    const bars = attemptBars({ attempts_distribution: [{ attempts: '1', requests: 30 }, { attempts: '2', requests: 0 }, { attempts: '3', requests: 10 }] });
    expect(bars.map((b) => b.label)).toEqual(['1', '2', '3']);
    expect(bars[2].share).toBeCloseTo(0.25);
    expect(bars[0].retried).toBe(false);
    expect(bars[2].retried).toBe(true);
    expect(attemptBars(null)).toEqual([]);
  });
  it('builds minute series in unix seconds', () => {
    const s = minuteSeries({ minutes: [{ minute: '2026-10-09T10:00:00Z', calls: 100, errors: 40, retries: 30 }] }, 'retry_storm');
    expect(s.map((x) => x.name)).toEqual(['calls', 'errors', 'retries']);
    expect(s[0].points[0]).toEqual([Date.parse('2026-10-09T10:00:00Z') / 1000, 100]);
    expect(minuteSeries({}, 'cascade').length).toBe(2);
  });
  it('measures the cascade chain from its root', () => {
    const hops = chainHops({ hops: [
      { service: 'payment', started_at: '2026-10-09T10:00:00Z', error_rate: 0.5, baseline_rate: 0.01, source: 'server' },
      { service: 'checkout', started_at: '2026-10-09T10:00:10Z', error_rate: 0.3, source: 'server' },
      { service: 'frontend', started_at: '2026-10-09T10:00:20Z', error_rate: 0.2, source: 'server' },
    ] });
    expect(hops.map((h) => h.offsetS)).toEqual([0, 10, 20]);
    expect(hops[0].root).toBe(true);
    expect(hops[1].baselineRate).toBe(0);
    expect(chainHops(undefined)).toEqual([]);
  });
  it('reads breaker facts, inferred or explicit', () => {
    const f = breakerFacts({ detection: 'inferred', calls_per_min_before: 60, calls_per_min_during: 3, call_rate_drop: 0.95, error_rate_before: 0.8,
      burst_started_at: 'a', open_started_at: 'b', recovered_at: null, caller_traffic_ratio: null, explicit_open_calls: 0 });
    expect(f.inferred).toBe(true);
    expect(f.callerTraffic).toBeNull();
    expect(f.phases.map(([l]) => l)).toEqual(['Error burst', 'Calls dropped']);
    const x = breakerFacts({ detection: 'explicit', explicit_open_calls: 12 });
    expect(x.inferred).toBe(false);
    expect(x.explicitOpenCalls).toBe(12);
  });
});

describe('links and kpis', () => {
  it('builds drill-down links', () => {
    expect(tracesLink('checkout', 'POST /charge')).toBe('/traces?service=checkout&operation=POST+%2Fcharge&errors=true');
    expect(tracesLink('a b')).toBe('/traces?service=a+b&errors=true');
    expect(mapLink('a/b')).toBe('/service-map?service=a%2Fb');
  });
  it('reads counts', () => {
    expect(kpis({ active: 2, total: 5, counts: { retry_storm: 3, cascade: 2 } })).toEqual({ active: 2, storms: 3, breakers: 0, cascades: 2, total: 5 });
    expect(kpis(null).total).toBe(0);
  });
});
