/**
 * Public types of the Nochaos browser SDK. The wire shapes mirror what the
 * rum-collector accepts (docs/rum.md); they are duplicated rather than
 * imported because the SDK ships to customer pages with no coupling to the
 * server.
 */

/** A raw rrweb event. Opaque: the SDK never inspects or rewrites it. */
export type RRWebEvent = { type: number; timestamp: number; data?: unknown };

/** The recorded end user, as identified by the host application. */
export interface NochaosUser {
  id?: string;
  email?: string;
  name?: string;
}

/** A timeline annotation the host application wants in the player. */
export interface NochaosMarker {
  /** Milliseconds relative to the session start. */
  t: number;
  type: 'error' | 'console_error' | 'network_error' | 'navigation' | 'rage_click' | 'dead_click' | 'custom';
  label?: string;
  level?: string;
}

/** How aggressively the recorder masks page content. */
export type PrivacyLevel = 'strict' | 'balanced' | 'off';

export type VitalName = 'LCP' | 'CLS' | 'INP' | 'FCP' | 'TTFB';

export interface VitalMetric {
  name: VitalName;
  /** Milliseconds, except CLS which is a unitless score. */
  value: number;
  rating: 'good' | 'needs-improvement' | 'poor';
}

/** Navigation Timing of the page load (snake_case: the collector's shape). */
export interface NavigationTiming {
  type: string;
  ttfb_ms: number;
  dns_ms: number;
  tcp_ms: number;
  request_ms: number;
  response_ms: number;
  dom_content_loaded_ms: number;
  load_ms: number;
  transfer_bytes: number;
}

/** Payload of an `nochaos/web-vitals@1` rrweb custom event. */
export interface VitalsPayload {
  url: string;
  final: boolean;
  metrics: VitalMetric[];
  navigation?: NavigationTiming;
}

export interface NochaosConfig {
  /** Ingest base URL, e.g. `https://ingest.nochaos.example`. Required. */
  endpoint: string;
  /**
   * API key (`oop_...`). Required unless `fetchCredentials` is set. A key in
   * a browser bundle is public by design: it can only write sessions into
   * its own account and environment, never read anything.
   */
  apiKey?: string;
  /** Identity of the person being recorded; may also be set later with `identify()`. */
  user?: NochaosUser;
  /** Indexed string attributes, e.g. `{ release: '2026.10.3' }`. Max 32. */
  attributes?: Record<string, string>;
  /** Masking policy. Default `balanced`: inputs masked, page text recorded. */
  privacy?: PrivacyLevel;
  /** CSS selectors whose subtrees are always masked. */
  maskSelectors?: string[];
  /** CSS selectors whose subtrees are never recorded at all. */
  blockSelectors?: string[];
  /** Flush when this many events accumulated. Default 200. */
  flushEventCount?: number;
  /** Flush at least this often, in ms. Default 5000. */
  flushIntervalMs?: number;
  /** Flush when the pending payload reaches this size in bytes. Default 512 KiB. */
  flushMaxBytes?: number;
  /** Record console errors as replayable events. Default true. */
  recordConsole?: boolean;
  /** Record fetch and XMLHttpRequest outcomes (status, timing). Default true. */
  recordNetwork?: boolean;
  /** Record `<canvas>` contents. Expensive; default false. */
  recordCanvas?: boolean;
  /** Measure Core Web Vitals and navigation timing. Default true. */
  recordWebVitals?: boolean;
  /** Fraction of visitors to record, 0..1. Default 1. */
  sampleRate?: number;
  /** Stop recording after this many ms. Default 4 h; the plan caps it server side. */
  maxSessionDurationMs?: number;
  /** Start a new session after this long without activity. Default 30 min. */
  sessionIdleTimeoutMs?: number;
  /** Mints short-lived keys from your own backend instead of embedding one. */
  fetchCredentials?: () => Promise<{ apiKey: string }>;
  /** Called for every batch that is permanently dropped. */
  onError?: (error: Error, context: { droppedEvents: number }) => void;
  /** Verbose diagnostics in the console. */
  debug?: boolean;
}

/** The recorder handle returned by `Nochaos.init`. */
export interface NochaosRecorder {
  readonly sessionId: string;
  readonly recording: boolean;
  identify(user: NochaosUser): void;
  setAttributes(attributes: Record<string, string>): void;
  addMarker(marker: Omit<NochaosMarker, 't'> & { t?: number }): void;
  pause(): void;
  resume(): void;
  flush(): Promise<void>;
  stop(): Promise<void>;
}
