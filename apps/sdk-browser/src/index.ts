/**
 * Nochaos browser SDK: records rrweb sessions with Core Web Vitals and
 * streams them to the platform's ingest endpoint.
 *
 * ```ts
 * import { Nochaos } from '@nochaos/browser';
 * const recorder = Nochaos.init({ endpoint: 'https://ingest.example', apiKey: 'oop_…' });
 * ```
 */

import { record } from 'rrweb';
import { getRecordConsolePlugin } from '@rrweb/rrweb-plugin-console-record';

import { Transport, encodeBatch, encodeEvent, type BatchHead, type EncodedEvent, type SessionMetaPayload } from './transport';
import { VitalsCollector, stripQuery } from './vitals';
import type { NochaosConfig, NochaosMarker, NochaosRecorder, NochaosUser, PrivacyLevel, RRWebEvent } from './types';

export * from './types';
export { rate as rateVital } from './vitals';

export const SDK_NAME = 'nochaos-browser';
export const SDK_VERSION = '1.0.0';

const SESSION_STORAGE_KEY = 'nochaos.session';

/** Custom event tag of a soft navigation (a client-side route change). */
export const NAVIGATION_TAG = 'nochaos/navigation@1';

/** rrweb console plugin options, shared by the recording and the signals-only mode. */
const consoleOptions = () => ({ level: ['error', 'warn', 'assert'] as Array<'error' | 'warn' | 'assert'>, lengthThreshold: 1000, stringifyOptions: { stringLengthLimit: 1000, numOfKeysLimit: 50, depthOfLimit: 4 } });

/** Minimum gap between two DOM-change ticks in signals-only mode. */
const MUTATION_TICK_MS = 250;

type Defaults = Required<Pick<NochaosConfig, 'flushEventCount' | 'flushIntervalMs' | 'flushMaxBytes' | 'sampleRate' | 'maxSessionDurationMs' | 'sessionIdleTimeoutMs' | 'privacy'>>;

/** Delay of the first batch after recording starts (see start()). */
export const FIRST_FLUSH_MS = 250;

const DEFAULTS: Defaults = {
  flushEventCount: 200,
  flushIntervalMs: 5_000,
  flushMaxBytes: 512 * 1024,
  sampleRate: 1,
  maxSessionDurationMs: 4 * 60 * 60 * 1000,
  sessionIdleTimeoutMs: 30 * 60 * 1000,
  privacy: 'balanced' as PrivacyLevel,
};

class Recorder implements NochaosRecorder {
  readonly sessionId: string;
  private readonly config: Defaults & NochaosConfig;
  private readonly transport: Transport;
  private readonly startedAt: number;
  /** Events serialized as they arrive: the only JSON.stringify each one gets. */
  private buffer: EncodedEvent[] = [];
  private pendingMarkers: NochaosMarker[] = [];
  private bufferedBytes = 0;
  private seq: number;
  private metaSent = false;
  private stopRecording: (() => void) | null = null;
  private vitals: VitalsCollector | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private firstFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private lifetimeTimer: ReturnType<typeof setTimeout> | null = null;
  private detachListeners: Array<() => void> = [];
  private paused = false;
  private stopped = false;
  private user?: NochaosUser;
  private attributes: Record<string, string>;
  /** The current route (query and fragment stripped), for soft navigations. */
  private routeUrl = '';
  /** Uncaught errors whose console plugin copy has not been seen yet (same dispatch). */
  private uncaughtPending = 0;
  /**
   * The plan keeps no DOM recording: only the signals (vitals, console,
   * network, clicks, navigation) are sent, never the snapshot or mutations.
   */
  private signalsOnly = false;

  constructor(config: NochaosConfig) {
    this.config = { ...DEFAULTS, ...config };
    this.user = config.user;
    this.attributes = { ...(config.attributes ?? {}) };
    this.startedAt = Date.now();
    this.sessionId = resumeOrCreateSessionId(this.config.sessionIdleTimeoutMs);
    // A resumed session continues its batch sequence: the collector keys
    // chunks on (session, seq), so restarting at 1 on every page load would
    // make every page after the first a duplicate of the first.
    this.seq = storedSeq();
    this.transport = new Transport({
      endpoint: this.config.endpoint.replace(/\/+$/, ''),
      getApiKey: () => this.resolveApiKey(),
      onError: config.onError,
      debug: config.debug,
      onAccepted: (ack) => {
        if (ack?.replay === false) this.disableReplay();
      },
    });
    this.start();
  }

  get recording(): boolean {
    return !this.stopped && !this.paused;
  }

  private start(): void {
    // Before rrweb: the SDK's error listeners must run before the console
    // plugin's, so the plugin's copy of an uncaught error can be recognised.
    if (this.config.recordNetwork !== false) this.attachErrorListeners();
    this.signalsOnly = storedReplayOff(this.sessionId);
    if (this.signalsOnly) this.startSignals(true);
    else this.startRecording();
    this.flushTimer = setInterval(() => void this.flush(), this.config.flushIntervalMs);
    // The first batch (snapshot and meta) goes out right away, not at the
    // first interval: a visitor who leaves within the interval would
    // otherwise send it only from pagehide, as a keepalive request that
    // needs a CORS preflight (Authorization header), and Chrome drops that
    // preflight with the page: the whole first page was lost. Once one
    // request went through, the preflight is cached (max-age 10 min) and the
    // unload flush works.
    this.firstFlushTimer = setTimeout(() => void this.flush(), FIRST_FLUSH_MS);
    this.lifetimeTimer = setTimeout(() => void this.stop(), this.config.maxSessionDurationMs);
    // Vitals before the unload handlers: listeners run in registration
    // order, and the final reading must be in the buffer the flush carries.
    if (this.config.recordWebVitals !== false) {
      this.vitals = new VitalsCollector({ emit: (event) => this.onEvent(event) });
      this.vitals.start();
    }
    this.attachUnloadHandlers();
    if (this.config.recordNetwork !== false) this.attachNetworkInstrumentation();
    this.attachRouteTracking();
  }

  private startRecording(): void {
    this.stopRecording =
      record({
        emit: (event) => this.onEvent(event as RRWebEvent),
        ...this.maskingOptions(),
        recordCanvas: this.config.recordCanvas ?? false,
        collectFonts: false,
        // Scripts never run in a replay; recording them only adds bytes.
        slimDOMOptions: { script: true, comment: true },
        // A fresh full snapshot every 5 min: seeking into a long session
        // must not replay every mutation from the beginning.
        checkoutEveryNms: 5 * 60 * 1000,
        // Pointer and scroll streams dominate the bytes of an idle-looking
        // session; these rates still replay smoothly. An input records its
        // final value, not every keystroke (masked values are masked anyway).
        sampling: { mousemove: 50, scroll: 150, input: 'last' },
        plugins:
          this.config.recordConsole === false
            ? []
            : [getRecordConsolePlugin(consoleOptions())],
      }) ?? null;
  }

  /**
   * Signals without the DOM: what the index and the markers are built from
   * (navigation, console, clicks and DOM-change ticks for dead clicks), at a
   * fraction of the bytes of a recording. `withMeta` stands in for the
   * rrweb meta event of a page load the recording would have emitted.
   */
  private startSignals(withMeta: boolean): void {
    const stops: Array<() => void> = [];
    if (withMeta) this.onEvent({ type: 4, timestamp: Date.now(), data: { href: location.href, width: window.innerWidth, height: window.innerHeight } });
    if (this.config.recordConsole !== false) {
      const plugin = getRecordConsolePlugin(consoleOptions());
      try {
        const stop = plugin.observer?.((payload: unknown) => this.onEvent({ type: 6, timestamp: Date.now(), data: { plugin: plugin.name, payload } }), window as never, plugin.options);
        if (stop) stops.push(stop);
      } catch {
        /* console capture is best effort */
      }
    }
    if (typeof document.addEventListener === 'function') {
      const onClick = (e: MouseEvent) => this.onEvent({ type: 3, timestamp: Date.now(), data: { source: 2, type: 2, id: 0, x: e.clientX, y: e.clientY } });
      document.addEventListener('click', onClick, true);
      stops.push(() => document.removeEventListener('click', onClick, true));
    }
    if (typeof MutationObserver === 'function' && document.documentElement) {
      // An empty mutation event per burst: enough for the server to tell a
      // click that changed something from a dead one, with no page content.
      let last = 0;
      let pending: ReturnType<typeof setTimeout> | null = null;
      const tick = () => {
        pending = null;
        last = Date.now();
        this.onEvent({ type: 3, timestamp: last, data: { source: 0, texts: [], attributes: [], removes: [], adds: [] } });
      };
      const observer = new MutationObserver(() => {
        if (pending !== null) return;
        const wait = last + MUTATION_TICK_MS - Date.now();
        if (wait <= 0) tick();
        else pending = setTimeout(tick, wait);
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
      stops.push(() => {
        observer.disconnect();
        if (pending !== null) clearTimeout(pending);
      });
    }
    this.stopRecording = () => stops.forEach((stop) => stop());
  }

  /**
   * The collector acknowledged a batch with `replay: false`: the plan keeps
   * no recording, so the DOM stops leaving the page. Remembered for the rest
   * of the session, so the next page loads start without it.
   */
  private disableReplay(): void {
    if (this.signalsOnly || this.stopped) return;
    this.signalsOnly = true;
    storeReplayOff();
    this.stopRecording?.();
    this.stopRecording = null;
    this.startSignals(false);
  }

  /**
   * `balanced` is the default because a fully masked replay is technically
   * a recording and practically useless. Inputs are always masked at
   * `balanced` and above: that is where passwords and card numbers live.
   */
  private maskingOptions() {
    const level = this.config.privacy;
    const blockSelector = this.config.blockSelectors?.join(',') || undefined;
    const maskTextSelector = this.config.maskSelectors?.join(',') || undefined;
    if (level === 'off') return { maskAllInputs: false, maskTextSelector, blockSelector };
    if (level === 'strict') {
      return { maskAllInputs: true, maskTextSelector: '*', blockSelector, maskInputOptions: { password: true, email: true, tel: true, text: true, number: true } };
    }
    return { maskAllInputs: true, maskTextSelector, blockSelector, maskInputOptions: { password: true, email: true, tel: true } };
  }

  private onEvent(event: RRWebEvent): void {
    if (this.stopped || this.paused) return;
    if (this.uncaughtPending > 0 && isConsoleError(event)) {
      this.uncaughtPending -= 1;
      event = markUncaught(event);
    }
    const encoded = encodeEvent(event);
    if (!encoded) return;
    this.buffer.push(encoded);
    this.bufferedBytes += encoded.bytes;
    if (this.buffer.length >= this.config.flushEventCount || this.bufferedBytes >= this.config.flushMaxBytes) void this.flush();
  }

  /**
   * Attaches the visitor to the session. Before the first batch leaves the
   * page the identity simply rides in that batch's meta; afterwards the
   * queued batches are drained first, because the collector only accepts
   * an identity for a session it has already indexed.
   */
  identify(user: NochaosUser): void {
    this.user = { ...this.user, ...user };
    if (this.stopped || !this.metaSent) return;
    const identified = this.user;
    void this.flush().then(() => this.transport.identify(this.sessionId, identified));
  }

  /**
   * Attributes ride in the batch meta. Once the meta of this page has been
   * sent, the next batch carries it again: the collector merges attributes
   * from any batch, so a value set late (after a login without a reload)
   * still reaches the session.
   */
  setAttributes(attributes: Record<string, string>): void {
    this.attributes = { ...this.attributes, ...attributes };
    this.metaSent = false;
  }

  addMarker(marker: Omit<NochaosMarker, 't'> & { t?: number }): void {
    this.pendingMarkers.push({ t: marker.t ?? Date.now() - this.startedAt, type: marker.type, label: marker.label, level: marker.level });
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0 && this.pendingMarkers.length === 0) return;
    const events = this.buffer;
    const markers = this.pendingMarkers;
    this.buffer = [];
    this.pendingMarkers = [];
    this.bufferedBytes = 0;
    // The server rejects a first batch without a full snapshot: hold the
    // events back instead of losing the whole session.
    if (this.seq === 1 && !events.some((e) => e.type === 2)) {
      this.buffer = events.concat(this.buffer);
      this.pendingMarkers = markers.concat(this.pendingMarkers);
      return;
    }
    const head: BatchHead = { session_id: this.sessionId, seq: this.seq };
    if (markers.length > 0) head.markers = markers;
    if (!this.metaSent) {
      head.meta = this.buildMeta();
      this.metaSent = true;
    }
    this.seq += 1;
    touchStoredSession(this.seq);
    this.transport.enqueue(encodeBatch(head, events));
    await this.transport.flush();
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    // Drain the vitals while events are still accepted: the final reading
    // is the one that matters.
    this.vitals?.stop();
    this.vitals = null;
    this.stopped = true;
    this.stopRecording?.();
    this.stopRecording = null;
    if (this.flushTimer !== null) clearInterval(this.flushTimer);
    if (this.firstFlushTimer !== null) clearTimeout(this.firstFlushTimer);
    if (this.lifetimeTimer !== null) clearTimeout(this.lifetimeTimer);
    this.detachListeners.forEach((detach) => detach());
    this.detachListeners = [];
    await this.flush();
    try {
      this.transport.closeSession(this.sessionId, location.href, await this.transport.authorization());
    } catch {
      /* the server closes idle sessions regardless */
    }
    clearStoredSession();
  }

  private buildMeta(): SessionMetaPayload {
    return {
      sdk: SDK_NAME,
      sdk_version: SDK_VERSION,
      started_at: new Date(this.startedAt).toISOString(),
      user: this.user,
      client: {
        user_agent: navigator.userAgent,
        screen: { width: window.innerWidth, height: window.innerHeight },
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      entry_url: location.href,
      attributes: Object.keys(this.attributes).length > 0 ? this.attributes : undefined,
    };
  }

  private async resolveApiKey(): Promise<string> {
    if (this.config.fetchCredentials) return (await this.config.fetchCredentials()).apiKey;
    if (!this.config.apiKey) throw new Error('nochaos: either apiKey or fetchCredentials must be configured');
    return this.config.apiKey;
  }

  /**
   * `visibilitychange` to hidden is the only signal Safari on iOS fires
   * reliably; `pagehide` covers the back/forward cache. `beforeunload` is
   * not used: it disables the bfcache in some browsers.
   */
  private attachUnloadHandlers(): void {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void this.flushViaKeepalive();
    };
    const onPageHide = () => void this.flushViaKeepalive();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    this.detachListeners.push(() => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    });
  }

  private async flushViaKeepalive(): Promise<void> {
    if (this.buffer.length === 0) return;
    if (this.seq === 1 && !this.buffer.some((e) => e.type === 2)) return;
    const events = this.buffer;
    const head: BatchHead = { session_id: this.sessionId, seq: this.seq };
    if (this.pendingMarkers.length > 0) head.markers = this.pendingMarkers;
    if (!this.metaSent) {
      head.meta = this.buildMeta();
      this.metaSent = true;
    }
    this.buffer = [];
    this.pendingMarkers = [];
    this.bufferedBytes = 0;
    this.seq += 1;
    touchStoredSession(this.seq);
    try {
      this.transport.sendOnUnload(head, events, await this.transport.authorization());
    } catch {
      /* unload is best effort by definition */
    }
  }

  /** Records fetch and XMLHttpRequest outcomes as rrweb plugin events. */
  private attachNetworkInstrumentation(): void {
    const originalFetch = window.fetch;
    const emit = (requests: unknown[]) => this.onEvent({ type: 6, timestamp: Date.now(), data: { plugin: 'rrweb/network@1', payload: { requests } } });
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const startTime = Date.now();
      const url = typeof args[0] === 'string' ? args[0] : args[0] instanceof URL ? args[0].href : (args[0] as Request).url;
      const method = (args[1]?.method ?? (args[0] as Request)?.method ?? 'GET').toUpperCase();
      // The SDK's own traffic is not part of the customer's page.
      if (url.includes('/v1/rum/')) return originalFetch(...args);
      try {
        const response = await originalFetch(...args);
        emit([{ type: 'fetch', method, url, status: response.status, start_time: startTime, end_time: Date.now() }]);
        return response;
      } catch (error) {
        emit([{ type: 'fetch', method, url, status: 0, start_time: startTime, end_time: Date.now() }]);
        throw error;
      }
    };
    this.detachListeners.push(() => {
      window.fetch = originalFetch;
    });
    this.attachXHRInstrumentation(emit);
  }

  /**
   * XMLHttpRequest is what axios (in the browser), jQuery and Angular's
   * HttpClient use: recorded like fetch, status 0 for a request that never
   * completed (network error, abort, timeout).
   */
  private attachXHRInstrumentation(emit: (requests: unknown[]) => void): void {
    const XHR = (window as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest;
    if (typeof XHR !== 'function' || !XHR.prototype) return;
    const proto = XHR.prototype;
    const originalOpen = proto.open as (...args: unknown[]) => void;
    const originalSend = proto.send as (...args: unknown[]) => void;
    const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    proto.open = function (this: XMLHttpRequest, ...args: unknown[]) {
      const [method, url] = args;
      requests.set(this, { method: String(method ?? 'GET').toUpperCase(), url: url instanceof URL ? url.href : String(url) });
      return originalOpen.apply(this, args);
    } as typeof proto.open;
    proto.send = function (this: XMLHttpRequest, ...args: unknown[]) {
      const request = requests.get(this);
      // The SDK's own traffic is not part of the customer's page.
      if (request && !request.url.includes('/v1/rum/')) {
        const startTime = Date.now();
        const onEnd = () => {
          this.removeEventListener('loadend', onEnd);
          emit([{ type: 'xhr', method: request.method, url: request.url, status: this.status || 0, start_time: startTime, end_time: Date.now() }]);
        };
        this.addEventListener('loadend', onEnd);
      }
      return originalSend.apply(this, args);
    } as typeof proto.send;
    this.detachListeners.push(() => {
      proto.open = originalOpen as typeof proto.open;
      proto.send = originalSend as typeof proto.send;
    });
  }

  /**
   * JS errors as markers. The rrweb console plugin also records an uncaught
   * error, as a console error, in the same dispatch: these listeners run
   * first and mark that copy, so the collector counts the error once.
   */
  private attachErrorListeners(): void {
    const noteUncaught = () => {
      this.uncaughtPending += 1;
      setTimeout(() => {
        this.uncaughtPending = 0;
      }, 0);
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      noteUncaught();
      this.addMarker({ type: 'error', label: String(event.reason?.message ?? event.reason ?? 'Unhandled promise rejection'), level: 'error' });
    };
    const onError = (event: ErrorEvent) => {
      noteUncaught();
      this.addMarker({ type: 'error', label: event.message, level: 'error' });
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('error', onError);
    this.detachListeners.push(() => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('error', onError);
    });
  }

  /**
   * Single-page apps change route without a page load: every pushState,
   * replaceState, popstate and hashchange that lands on a new url (query and
   * fragment stripped) is a page view of its own, and the vitals from then
   * on belong to it.
   */
  private attachRouteTracking(): void {
    this.routeUrl = stripQuery(location.href);
    const onChange = () => this.onRouteChange();
    const h = typeof history !== 'undefined' ? history : undefined;
    const originalPush = h?.pushState;
    const originalReplace = h?.replaceState;
    if (h && typeof originalPush === 'function' && typeof originalReplace === 'function') {
      const patchedPush = function (this: History, ...args: Parameters<History['pushState']>) {
        const result = originalPush.apply(this, args);
        onChange();
        return result;
      };
      const patchedReplace = function (this: History, ...args: Parameters<History['replaceState']>) {
        const result = originalReplace.apply(this, args);
        onChange();
        return result;
      };
      h.pushState = patchedPush;
      h.replaceState = patchedReplace;
      this.detachListeners.push(() => {
        // Another library may have wrapped ours since: only undo our own.
        if (h.pushState === patchedPush) h.pushState = originalPush;
        if (h.replaceState === patchedReplace) h.replaceState = originalReplace;
      });
    }
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    this.detachListeners.push(() => {
      window.removeEventListener('popstate', onChange);
      window.removeEventListener('hashchange', onChange);
    });
  }

  private onRouteChange(): void {
    if (this.stopped) return;
    const url = stripQuery(location.href);
    if (url === this.routeUrl) return;
    this.routeUrl = url;
    this.vitals?.navigate(url);
    this.onEvent({ type: 5, timestamp: Date.now(), data: { tag: NAVIGATION_TAG, payload: { url } } });
  }
}

/** A console plugin event at error level. */
function isConsoleError(event: RRWebEvent): boolean {
  if (event.type !== 6) return false;
  const data = event.data as { plugin?: unknown; payload?: { level?: unknown } } | undefined;
  return typeof data?.plugin === 'string' && data.plugin.startsWith('rrweb/console') && data.payload?.level === 'error';
}

/** Flags the console copy of an uncaught error; the collector counts the SDK's error marker instead. */
function markUncaught(event: RRWebEvent): RRWebEvent {
  const data = event.data as { plugin: string; payload: Record<string, unknown> };
  return { ...event, data: { ...data, payload: { ...data.payload, uncaught: true } } };
}

/** Entry point of the SDK. */
export const Nochaos = {
  /**
   * Start recording. Returns `null` when the visitor falls outside the
   * sample rate, or outside a browser (SSR), so a module-level call is safe.
   */
  init(config: NochaosConfig): NochaosRecorder | null {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    const sampleRate = config.sampleRate ?? DEFAULTS.sampleRate;
    if (sampleRate < 1 && Math.random() >= sampleRate) return null;
    if (!config.endpoint) throw new Error('nochaos: endpoint is required');
    if (!config.apiKey && !config.fetchCredentials) throw new Error('nochaos: either apiKey or fetchCredentials is required');
    return new Recorder(config);
  },
};

export default Nochaos;

/**
 * Reuse the stored session id across page navigations, so a multi-page
 * journey is one replay rather than five fragments. A gap longer than the
 * idle timeout starts a fresh session.
 */
export function resumeOrCreateSessionId(idleTimeoutMs: number, now = Date.now()): string {
  try {
    const stored = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (stored) {
      const { id, lastSeen } = JSON.parse(stored) as { id: string; lastSeen: number; seq?: number };
      if (id && now - lastSeen < idleTimeoutMs) {
        touchStoredSession(storedSeq(), id);
        return id;
      }
    }
  } catch {
    // sessionStorage throws in Safari private mode and sandboxed iframes.
  }
  const id = generateSessionId();
  touchStoredSession(1, id);
  return id;
}

type StoredSession = { id?: string; lastSeen?: number; seq?: number; replay?: boolean };

function readStoredSession(): StoredSession {
  return JSON.parse(sessionStorage.getItem(SESSION_STORAGE_KEY) ?? '{}') as StoredSession;
}

function touchStoredSession(seq: number, id?: string): void {
  try {
    const stored = readStoredSession();
    const current = id ?? stored.id;
    if (!current) return;
    const next: StoredSession = { id: current, lastSeen: Date.now(), seq };
    // The replay flag belongs to the session: a new session asks again.
    if (stored.id === current && stored.replay === false) next.replay = false;
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

/** Whether the collector already said this session keeps no recording. */
export function storedReplayOff(sessionId: string): boolean {
  try {
    const stored = readStoredSession();
    return stored.id === sessionId && stored.replay === false;
  } catch {
    return false;
  }
}

function storeReplayOff(): void {
  try {
    const stored = readStoredSession();
    if (!stored.id) return;
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...stored, replay: false }));
  } catch {
    /* storage unavailable */
  }
}

/** The next batch sequence of a resumed session (1 for a new one). */
export function storedSeq(): number {
  try {
    const { seq } = JSON.parse(sessionStorage.getItem(SESSION_STORAGE_KEY) ?? '{}') as { seq?: number };
    return typeof seq === 'number' && seq >= 1 ? seq : 1;
  } catch {
    return 1;
  }
}

function clearStoredSession(): void {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** RFC 4122 v4 id, matching the collector's `[A-Za-z0-9_-]{8,64}` rule. */
export function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
