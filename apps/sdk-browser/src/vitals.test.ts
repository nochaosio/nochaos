import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VitalsCollector } from './vitals';
import type { RRWebEvent, VitalsPayload } from './types';

// A PerformanceObserver double: entries are delivered by `deliver`, or left
// pending for `takeRecords` with `queue`.
type Fake = { type: string; options: Record<string, unknown>; callback: (list: { getEntries: () => PerformanceEntry[] }) => void; pending: PerformanceEntry[] };
let observers: Fake[] = [];
let supported = new Set(['largest-contentful-paint', 'layout-shift', 'event', 'first-input', 'paint']);
class FakeObserver {
  private fake: Fake;
  constructor(callback: Fake['callback']) {
    this.fake = { type: '', options: {}, callback, pending: [] };
  }
  observe(options: { type: string } & Record<string, unknown>) {
    if (!supported.has(options.type)) throw new TypeError('unsupported entry type');
    this.fake.type = options.type;
    this.fake.options = options;
    observers.push(this.fake);
  }
  disconnect() {}
  takeRecords() {
    const out = this.fake.pending;
    this.fake.pending = [];
    return out;
  }
}
const deliver = (type: string, entries: Array<Record<string, unknown>>) => {
  for (const o of observers.filter((x) => x.type === type)) o.callback({ getEntries: () => entries.map((e) => ({ entryType: type, ...e }) as unknown as PerformanceEntry) });
};
const queue = (type: string, entries: Array<Record<string, unknown>>) => {
  for (const o of observers.filter((x) => x.type === type)) o.pending.push(...entries.map((e) => ({ entryType: type, ...e }) as unknown as PerformanceEntry));
};

let nav: Record<string, unknown> | undefined;
let perfNow = 0;
const listeners = new Map<string, () => void>();

beforeEach(() => {
  observers = [];
  supported = new Set(['largest-contentful-paint', 'layout-shift', 'event', 'first-input', 'paint']);
  perfNow = 0;
  nav = { type: 'navigate', responseStart: 120, domainLookupStart: 0, domainLookupEnd: 0, connectStart: 0, connectEnd: 0, requestStart: 100, responseEnd: 150, domContentLoadedEventEnd: 0, loadEventEnd: 0, transferSize: 900 };
  listeners.clear();
  vi.stubGlobal('PerformanceObserver', FakeObserver);
  vi.stubGlobal('performance', { now: () => perfNow, getEntriesByType: () => (nav ? [nav] : []) });
  vi.stubGlobal('location', { href: 'https://shop.example/?q=1' });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (t: string, fn: () => void) => listeners.set(`d:${t}`, fn), removeEventListener: () => undefined });
  vi.stubGlobal('window', { addEventListener: (t: string, fn: () => void) => listeners.set(`w:${t}`, fn), removeEventListener: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

function collector() {
  const events: RRWebEvent[] = [];
  const c = new VitalsCollector({ emit: (e) => events.push(e), reportIntervalMs: 60_000 });
  c.start();
  const payloads = () => events.map((e) => (e.data as { payload: VitalsPayload }).payload);
  const metric = (p: VitalsPayload, name: string) => p.metrics.find((m) => m.name === name)?.value;
  return { c, payloads, metric };
}

describe('web vitals semantics (RUM-01)', () => {
  it('reports CLS 0 for a page that never shifts, on pagehide', () => {
    const { payloads, metric } = collector();
    listeners.get('w:pagehide')!();
    const [p] = payloads();
    expect(p.final).toBe(true);
    expect(metric(p, 'CLS')).toBe(0);
  });

  it('reports on visibilitychange to hidden', () => {
    const { payloads } = collector();
    (document as { visibilityState: string }).visibilityState = 'hidden';
    listeners.get('d:visibilitychange')!();
    expect(payloads()).toHaveLength(1);
  });

  it('reports INP for a fast interaction, ignores entries that are not interactions', () => {
    const { c, payloads, metric } = collector();
    expect(observers.find((o) => o.type === 'event')?.options.durationThreshold).toBe(16);
    deliver('first-input', [{ startTime: 10, duration: 8, interactionId: 1 }]);
    deliver('event', [{ startTime: 20, duration: 400 }]); // a hover: no interactionId
    deliver('event', [{ startTime: 30, duration: 24, interactionId: 2 }]);
    c.stop();
    expect(metric(payloads()[0], 'INP')).toBe(24);
  });

  it('reports INP of a page whose only interaction is shorter than any event threshold', () => {
    const { c, payloads, metric } = collector();
    deliver('first-input', [{ startTime: 10, duration: 8, interactionId: 1 }]);
    c.stop();
    expect(metric(payloads()[0], 'INP')).toBe(8);
  });

  it('keeps CLS absent where the browser cannot measure it', () => {
    supported.delete('layout-shift');
    const { c, payloads, metric } = collector();
    c.stop();
    expect(metric(payloads()[0], 'CLS')).toBeUndefined();
  });
});

describe('navigation timing (RUM-07)', () => {
  it('reads the load timing again at report time once the load event happened', () => {
    const { c, payloads } = collector();
    nav = { ...nav, domContentLoadedEventEnd: 300, loadEventEnd: 450 };
    c.stop();
    expect(payloads()[0].navigation).toMatchObject({ load_ms: 450, dom_content_loaded_ms: 300 });
  });
});

describe('soft navigations (RUM-02)', () => {
  it('attributes vitals to the route they happened on and load vitals to the first route only', () => {
    const { c, payloads, metric } = collector();
    deliver('largest-contentful-paint', [{ startTime: 84 }]);
    deliver('paint', [{ name: 'first-contentful-paint', startTime: 60 }]);
    // A shift just before the route change, not delivered yet.
    perfNow = 1000;
    queue('layout-shift', [{ startTime: 900, value: 0.2, hadRecentInput: false }]);
    location.href = 'https://shop.example/produtos?page=2';
    c.navigate(location.href);
    perfNow = 2000;
    deliver('largest-contentful-paint', [{ startTime: 1500 }]); // a late LCP belongs to no route
    deliver('event', [{ startTime: 1600, duration: 48, interactionId: 3 }]);
    c.stop();
    const [first, second] = payloads();
    expect(first.url).toBe('https://shop.example/');
    expect(first.final).toBe(true);
    expect(metric(first, 'LCP')).toBe(84);
    expect(metric(first, 'CLS')).toBe(0.2);
    expect(first.navigation).toBeDefined();
    expect(second.url).toBe('https://shop.example/produtos');
    expect(metric(second, 'LCP')).toBeUndefined();
    expect(metric(second, 'FCP')).toBeUndefined();
    expect(metric(second, 'TTFB')).toBeUndefined();
    expect(second.navigation).toBeUndefined();
    expect(metric(second, 'CLS')).toBe(0);
    expect(metric(second, 'INP')).toBe(48);
  });

  it('ignores a navigation to the same url', () => {
    const { c, payloads } = collector();
    c.navigate('https://shop.example/?q=2#top');
    expect(payloads()).toHaveLength(0);
  });
});
