/**
 * Real user monitoring: Core Web Vitals and navigation timing.
 *
 * The readings ride the ordinary rrweb stream as custom (type 5) events:
 * no second endpoint, no second auth surface, the same retries and unload
 * path, and a slow page links straight to the recording of somebody
 * waiting for it.
 */

import type { NavigationTiming, RRWebEvent, VitalMetric, VitalName, VitalsPayload } from './types';

export const VITALS_TAG = 'nochaos/web-vitals@1';

/** Google's thresholds as [good, poor]; the server re-rates every value. */
export const THRESHOLDS: Record<VitalName, [number, number]> = {
  LCP: [2500, 4000],
  CLS: [0.1, 0.25],
  INP: [200, 500],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

export function rate(name: VitalName, value: number): VitalMetric['rating'] {
  const [good, poor] = THRESHOLDS[name];
  if (value <= good) return 'good';
  if (value <= poor) return 'needs-improvement';
  return 'poor';
}

/** CLS accumulates over session windows: max 5 s long, split by a 1 s gap. */
const CLS_WINDOW_MS = 5000;
const CLS_GAP_MS = 1000;
/**
 * Smallest duration an event-timing observer may request. Shorter
 * interactions still count: `first-input` reports the first one whatever
 * its duration, as the web-vitals library does.
 */
const INP_THRESHOLD_MS = 16;

interface VitalsOptions {
  emit: (event: RRWebEvent) => void;
  reportIntervalMs?: number;
}

type EntryHandler = (entries: PerformanceEntry[]) => void;

/**
 * Observes the vitals of the current page. Metrics are reported more than
 * once on purpose: LCP and CLS are not final until the page is hidden, and
 * a tab the OS kills would otherwise report nothing. The server keeps the
 * worst value per page, so late reports refine rather than corrupt.
 *
 * Semantics follow the web-vitals library: CLS is reported as 0 for a page
 * that never shifts and INP for every page with an interaction however fast,
 * so a p75 is computed over every page view and not only over the bad ones.
 * In a single-page app every route is a page of its own ({@link navigate}):
 * CLS and INP belong to the route they happened on, the load metrics (LCP,
 * FCP, TTFB, navigation timing) to the first route only.
 */
export class VitalsCollector {
  private readonly emit: (event: RRWebEvent) => void;
  private readonly reportIntervalMs: number;
  private readonly metrics = new Map<VitalName, number>();
  private readonly observers: Array<{ observer: PerformanceObserver; handler: EntryHandler }> = [];
  private detach: Array<() => void> = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private clsValue = 0;
  private clsWindowValue = 0;
  private clsWindowStart = 0;
  private clsWindowLast = 0;
  private clsSupported = false;
  private navigation?: NavigationTiming;
  private lastReported = '';
  private stopped = false;
  /** The route the current readings belong to (query and fragment stripped). */
  private url = '';
  /** True until the first soft navigation: load metrics belong to this route only. */
  private initialRoute = true;
  /** performance.now() at the start of the current route; earlier entries belong to the previous one. */
  private routeStart = 0;

  constructor(options: VitalsOptions) {
    this.emit = options.emit;
    this.reportIntervalMs = options.reportIntervalMs ?? 15_000;
  }

  start(): void {
    if (typeof PerformanceObserver === 'undefined') return;
    this.url = stripQuery(location.href);
    this.observeLCP();
    this.observeCLS();
    this.observeINP();
    this.observePaint();
    this.readNavigationTiming();
    this.timer = setInterval(() => this.report(), this.reportIntervalMs);
    const onHidden = () => {
      if (document.visibilityState === 'hidden') this.report(true);
    };
    const onPageHide = () => this.report(true);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    this.detach.push(() => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    });
  }

  /**
   * A soft navigation: closes the readings of the current route with a final
   * report and starts a new page. Entries the browser has not delivered yet
   * are drained first, so a shift right before the route change is not
   * charged to the next route.
   */
  navigate(rawUrl: string): void {
    const next = stripQuery(rawUrl);
    if (this.stopped || this.timer === null || next === this.url) return;
    this.drainObservers();
    this.report(true);
    this.url = next;
    this.initialRoute = false;
    this.navigation = undefined;
    this.metrics.clear();
    this.clsValue = 0;
    this.clsWindowValue = 0;
    this.clsWindowStart = 0;
    this.clsWindowLast = 0;
    if (this.clsSupported) this.metrics.set('CLS', 0);
    this.routeStart = now();
    this.lastReported = '';
  }

  stop(): void {
    if (this.stopped) return;
    this.drainObservers();
    this.report(true);
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.observers.forEach(({ observer }) => {
      try {
        observer.disconnect();
      } catch {
        /* already disconnected */
      }
    });
    this.detach.forEach((fn) => fn());
    this.detach = [];
  }

  private drainObservers(): void {
    for (const { observer, handler } of this.observers) {
      try {
        const pending = observer.takeRecords?.() ?? [];
        if (pending.length > 0) handler(pending);
      } catch {
        /* takeRecords unsupported */
      }
    }
  }

  private observe(type: string, options: PerformanceObserverInit, handler: EntryHandler): boolean {
    try {
      const observer = new PerformanceObserver((list) => handler(list.getEntries()));
      observer.observe({ type, buffered: true, ...options } as PerformanceObserverInit);
      this.observers.push({ observer, handler });
      return true;
    } catch {
      // An entry type this browser lacks: four of five metrics is the right outcome.
      return false;
    }
  }

  private observeLCP(): void {
    this.observe('largest-contentful-paint', {}, (entries) => {
      if (!this.initialRoute) return;
      const last = entries[entries.length - 1];
      if (last) this.metrics.set('LCP', Math.round(last.startTime));
    });
  }

  private observeCLS(): void {
    this.clsSupported = this.observe('layout-shift', {}, (entries) => {
      for (const entry of entries as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
        if (entry.hadRecentInput || entry.startTime < this.routeStart) continue;
        const t = entry.startTime;
        const startsNewWindow = this.clsWindowValue === 0 || t - this.clsWindowLast > CLS_GAP_MS || t - this.clsWindowStart > CLS_WINDOW_MS;
        if (startsNewWindow) {
          this.clsWindowValue = entry.value;
          this.clsWindowStart = t;
        } else {
          this.clsWindowValue += entry.value;
        }
        this.clsWindowLast = t;
        if (this.clsWindowValue > this.clsValue) {
          this.clsValue = this.clsWindowValue;
          this.metrics.set('CLS', Math.round(this.clsValue * 1000) / 1000);
        }
      }
    });
    // A page that never shifts has a CLS of 0, and that 0 is a sample.
    if (this.clsSupported && !this.metrics.has('CLS')) this.metrics.set('CLS', 0);
  }

  /**
   * INP approximated as the slowest interaction: the conservative side for
   * an alert. Only entries with an interactionId are interactions (a slow
   * hover is not); `first-input` covers an interaction shorter than the
   * smallest threshold the event observer accepts.
   */
  private observeINP(): void {
    const handler = (entries: PerformanceEntry[]) => {
      for (const entry of entries as Array<PerformanceEntry & { interactionId?: number }>) {
        if (entry.entryType === 'event' && !entry.interactionId) continue;
        if (entry.startTime < this.routeStart) continue;
        const duration = Math.round(entry.duration);
        const current = this.metrics.get('INP');
        if (current === undefined || duration > current) this.metrics.set('INP', duration);
      }
    };
    this.observe('event', { durationThreshold: INP_THRESHOLD_MS } as PerformanceObserverInit, handler);
    this.observe('first-input', {}, handler);
  }

  private observePaint(): void {
    this.observe('paint', {}, (entries) => {
      if (!this.initialRoute) return;
      for (const entry of entries) {
        if (entry.name === 'first-contentful-paint') this.metrics.set('FCP', Math.round(entry.startTime));
      }
    });
  }

  private readNavigationTiming(): void {
    try {
      const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      if (!nav) return;
      const ttfb = Math.max(0, Math.round(nav.responseStart));
      if (ttfb > 0) this.metrics.set('TTFB', ttfb);
      this.navigation = {
        type: nav.type,
        ttfb_ms: ttfb,
        dns_ms: Math.round(nav.domainLookupEnd - nav.domainLookupStart),
        tcp_ms: Math.round(nav.connectEnd - nav.connectStart),
        request_ms: Math.round(nav.responseStart - nav.requestStart),
        response_ms: Math.round(nav.responseEnd - nav.responseStart),
        dom_content_loaded_ms: Math.round(nav.domContentLoadedEventEnd),
        load_ms: Math.round(nav.loadEventEnd),
        transfer_bytes: nav.transferSize || 0,
      };
    } catch {
      /* Navigation Timing Level 2 unavailable */
    }
  }

  private report(final = false): void {
    if (this.stopped) return;
    // The SDK usually starts in <head>, before the load event: read the
    // timing again until it is complete, or the Load column stays empty.
    if (this.initialRoute && (!this.navigation || this.navigation.load_ms <= 0)) this.readNavigationTiming();
    if (this.metrics.size === 0 && !this.navigation) return;
    const metrics: VitalMetric[] = Array.from(this.metrics, ([name, value]) => ({ name, value, rating: rate(name, value) }));
    const navigation = this.initialRoute ? this.navigation : undefined;
    const fingerprint = JSON.stringify([this.url, metrics, navigation]);
    if (!final && fingerprint === this.lastReported) return;
    this.lastReported = fingerprint;
    const payload: VitalsPayload = { url: this.url, final, metrics, navigation };
    this.emit({ type: 5, timestamp: Date.now(), data: { tag: VITALS_TAG, payload } });
  }
}

function now(): number {
  try {
    return performance.now();
  } catch {
    return 0;
  }
}

/** Drop the query string and fragment before the url leaves the page. */
export function stripQuery(raw: string): string {
  const cut = raw.search(/[?#]/);
  return cut >= 0 ? raw.slice(0, cut) : raw;
}
