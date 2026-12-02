/**
 * The network layer: batching, retry, backpressure and the page-unload path.
 *
 * Everything here exists for one constraint ordinary API clients do not
 * have: the page can vanish at any moment, and the events buffered when it
 * does are exactly the ones an operator most wants to see.
 */

import type { NochaosMarker, NochaosUser, RRWebEvent } from './types';

export const RUM_PATH = '/v1/rum';

export interface SessionMetaPayload {
  sdk: string;
  sdk_version: string;
  started_at: string;
  user?: NochaosUser;
  client: { user_agent: string; screen: { width: number; height: number }; language: string; timezone: string };
  entry_url: string;
  attributes?: Record<string, string>;
}

export interface BatchPayload {
  session_id: string;
  seq: number;
  events: RRWebEvent[];
  meta?: SessionMetaPayload;
  markers?: NochaosMarker[];
}

/** The batch fields other than its events. */
export type BatchHead = Omit<BatchPayload, 'events'>;

/**
 * An rrweb event serialized once, when it is recorded. Size accounting,
 * batching, retries and the unload trim all reuse this string: a full
 * snapshot can be megabytes, and stringifying it again per step is
 * main-thread time a recorder must not take from the page.
 */
export interface EncodedEvent {
  json: string;
  type: number;
  /** UTF-8 length of `json`. */
  bytes: number;
}

/** A batch ready for the wire: the JSON body of a {@link BatchPayload}. */
export interface EncodedBatch {
  seq: number;
  /** JSON body; emptied once the gzip copy replaces it. */
  body: string;
  /** UTF-8 length of the JSON body. */
  bytes: number;
  events: number;
  /** Carries a full snapshot (rrweb type 2). */
  snapshot: boolean;
  /** Gzip of the body: undefined until tried, null when sent uncompressed. */
  gzip?: ArrayBuffer | null;
}

/** The fields of the collector's acknowledgement the SDK acts on. */
export interface BatchAck {
  /** False when the plan keeps no DOM recording: the SDK stops sending it. */
  replay?: boolean;
}

export interface TransportOptions {
  endpoint: string;
  getApiKey: () => Promise<string>;
  onError?: (error: Error, context: { droppedEvents: number }) => void;
  debug?: boolean;
  /** Called with the collector's acknowledgement of every accepted batch. */
  onAccepted?: (ack: BatchAck) => void;
  /** Gzip batch bodies where the browser has CompressionStream (default true). */
  compress?: boolean;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

/**
 * Batches held while offline. A recorder that buffers without bound turns a
 * flaky network into an out-of-memory crash on the customer's page. When the
 * queue is full the oldest batch without a full snapshot is dropped: recent
 * events describe what the user is doing now, which is what someone will be
 * looking for, and a snapshot is what lets the player rebuild the page.
 */
export const MAX_QUEUED_BATCHES = 40;
export const MAX_QUEUED_BYTES = 5 * 1024 * 1024;

/** Bodies below this go as they are: gzip saves too little to be worth a stream. */
export const COMPRESS_MIN_BYTES = 1024;

/**
 * Keepalive bodies share a 64 KiB budget per page; the session close and
 * the final vitals report ride the same budget, hence the headroom.
 */
export const UNLOAD_MAX_BYTES = 60_000;

/** Retry schedule in ms; full jitter is applied per attempt. */
export const RETRY_DELAYS_MS = [1_000, 3_000, 8_000, 20_000];

export type SendOutcome = { ok: true } | { ok: false; permanent: boolean; error: Error; retryAfterMs?: number };

export class Transport {
  private readonly options: TransportOptions;
  private readonly queue: EncodedBatch[] = [];
  private queuedBytes = 0;
  /** The batch being sent: never shed, its outcome removes it. */
  private inFlight: EncodedBatch | null = null;
  private readonly fetchFn: typeof fetch;
  /** The drain in flight, so `flush()` awaits it instead of returning early. */
  private draining: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pausedUntil = 0;

  constructor(options: TransportOptions) {
    this.options = options;
    this.fetchFn = options.fetch ?? ((...args) => fetch(...args));
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Bytes the queue holds (the gzip size once a batch is compressed). */
  get pendingBytes(): number {
    return this.queuedBytes;
  }

  enqueue(batch: BatchPayload | EncodedBatch): void {
    const encoded = 'body' in batch ? batch : encodeBatch(batch, encodeEvents(batch.events));
    this.queue.push(encoded);
    this.queuedBytes += heldBytes(encoded);
    this.shed();
    void this.drain();
  }

  async flush(): Promise<void> {
    await this.drain();
  }

  /** Enforces the count and byte caps, always keeping the newest batch. */
  private shed(): void {
    while (this.queue.length > 1 && (this.queue.length > MAX_QUEUED_BATCHES || this.queuedBytes > MAX_QUEUED_BYTES)) {
      const newest = this.queue.length - 1;
      let victim = this.queue.findIndex((b, i) => i < newest && b !== this.inFlight && !b.snapshot);
      if (victim < 0) victim = this.queue.findIndex((b, i) => i < newest && b !== this.inFlight);
      if (victim < 0) return;
      const [dropped] = this.queue.splice(victim, 1);
      this.queuedBytes -= heldBytes(dropped);
      this.report(new Error('nochaos: send queue is full, dropped the oldest batch'), dropped.events);
    }
  }

  private remove(batch: EncodedBatch): void {
    const i = this.queue.indexOf(batch);
    if (i < 0) return;
    this.queue.splice(i, 1);
    this.queuedBytes -= heldBytes(batch);
  }

  private drain(): Promise<void> {
    if (this.draining) return this.draining;
    if (this.queue.length === 0) return Promise.resolve();
    if (Date.now() < this.pausedUntil) {
      this.scheduleRetry(this.pausedUntil - Date.now());
      return Promise.resolve();
    }
    this.draining = this.drainLoop().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  private async drainLoop(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue[0];
      this.inFlight = batch;
      let outcome: SendOutcome;
      try {
        outcome = await this.send(batch);
      } finally {
        this.inFlight = null;
      }
      if (outcome.ok) {
        this.remove(batch);
        this.consecutiveFailures = 0;
        continue;
      }
      // A rejected batch will never be accepted however often it is
      // retried; keeping it would block every later batch behind a
      // permanent failure and silently end the recording.
      if (outcome.permanent) {
        this.remove(batch);
        this.report(outcome.error, batch.events);
        continue;
      }
      if (outcome.retryAfterMs) this.pausedUntil = Date.now() + outcome.retryAfterMs;
      this.consecutiveFailures += 1;
      this.scheduleRetry(this.backoffDelay());
      break;
    }
  }

  backoffDelay(): number {
    const base = RETRY_DELAYS_MS[Math.min(this.consecutiveFailures, RETRY_DELAYS_MS.length - 1)];
    // Full jitter: every tab that lost connectivity at the same moment must
    // not retry at the same moment.
    return Math.round(base * (0.5 + Math.random() * 0.5));
  }

  private scheduleRetry(delayMs: number): void {
    if (this.retryTimer !== null) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.drain();
    }, delayMs);
  }

  /**
   * The body as sent: gzip where the browser can (the collector inflates it
   * and applies its size limit to the inflated stream), plain otherwise.
   * Compressed once, on the first attempt; retries reuse it.
   */
  private async wireBody(batch: EncodedBatch): Promise<{ body: BodyInit; headers: Record<string, string> }> {
    if (batch.gzip === undefined) {
      batch.gzip = null;
      if (this.options.compress !== false && batch.bytes >= COMPRESS_MIN_BYTES) {
        const gz = await gzip(batch.body);
        if (gz && gz.byteLength < batch.bytes) {
          const queued = this.queue.includes(batch);
          if (queued) this.queuedBytes -= heldBytes(batch);
          batch.gzip = gz;
          batch.body = '';
          if (queued) this.queuedBytes += heldBytes(batch);
        }
      }
    }
    if (batch.gzip) return { body: batch.gzip, headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } };
    return { body: batch.body, headers: { 'Content-Type': 'application/json' } };
  }

  private async send(batch: EncodedBatch): Promise<SendOutcome> {
    let response: Response;
    try {
      const { body, headers } = await this.wireBody(batch);
      response = await this.fetchFn(`${this.options.endpoint}${RUM_PATH}/events`, {
        method: 'POST',
        headers: { ...headers, Authorization: await this.authorization() },
        body,
        // Authenticated by the key, never by a cookie: stays out of the
        // credentialed-CORS path entirely.
        credentials: 'omit',
        keepalive: false,
        mode: 'cors',
      });
    } catch (cause) {
      return { ok: false, permanent: false, error: asError(cause) };
    }
    if (response.ok) {
      this.log('batch accepted', batch.seq, batch.events);
      if (this.options.onAccepted) {
        try {
          this.options.onAccepted((await response.json()) as BatchAck);
        } catch {
          /* an acknowledgement without a body changes nothing */
        }
      }
      return { ok: true };
    }
    return classify(response.status, await readErrorMessage(response), response.headers.get('Retry-After'));
  }

  /**
   * Best-effort delivery during unload with `fetch(keepalive)`, not
   * `sendBeacon` (it cannot carry an Authorization header). Keepalive bodies
   * are capped at 64 KiB by the browser, so an oversized final batch is
   * trimmed (see {@link trimForUnload}) rather than dropped whole. The body
   * stays uncompressed: compressing is asynchronous, and the page may be
   * gone before it finishes.
   */
  sendOnUnload(head: BatchHead, events: EncodedEvent[], authorization: string): void {
    const batch = trimForUnload(head, events);
    if (!batch) return;
    try {
      void this.fetchFn(`${this.options.endpoint}${RUM_PATH}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: batch.body,
        credentials: 'omit',
        keepalive: true,
        mode: 'cors',
      });
    } catch {
      /* unload is best effort; the server closes idle sessions anyway */
    }
  }

  closeSession(sessionId: string, exitUrl: string, authorization: string): void {
    try {
      void this.fetchFn(`${this.options.endpoint}${RUM_PATH}/sessions/${encodeURIComponent(sessionId)}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: JSON.stringify({ exit_url: exitUrl }),
        credentials: 'omit',
        keepalive: true,
        mode: 'cors',
      });
    } catch {
      /* see sendOnUnload */
    }
  }

  async identify(sessionId: string, user: NochaosUser): Promise<void> {
    try {
      await this.fetchFn(`${this.options.endpoint}${RUM_PATH}/identify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: await this.authorization() },
        body: JSON.stringify({ session_id: sessionId, user }),
        credentials: 'omit',
        mode: 'cors',
      });
    } catch (cause) {
      this.report(asError(cause), 0);
    }
  }

  async authorization(): Promise<string> {
    return `Bearer ${await this.options.getApiKey()}`;
  }

  private report(error: Error, droppedEvents: number): void {
    this.log(error.message);
    this.options.onError?.(error, { droppedEvents });
  }

  private log(...args: unknown[]): void {
    if (this.options.debug) console.debug('[nochaos]', ...args);
  }
}

/**
 * A 4xx other than 408/429 means this exact payload is unacceptable (bad
 * key, malformed batch, closed session, session cap): retrying cannot
 * change it. 429 honours Retry-After; everything else is transient.
 */
export function classify(status: number, detail: string, retryAfter: string | null): SendOutcome {
  const error = new Error(`nochaos: collector returned ${status}: ${detail}`);
  const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
  return { ok: false, permanent, error, retryAfterMs: parseRetryAfter(retryAfter) };
}

export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/** Serializes one event; null when it cannot be (a cycle, a BigInt). */
export function encodeEvent(event: RRWebEvent): EncodedEvent | null {
  try {
    const json = JSON.stringify(event);
    if (typeof json !== 'string') return null;
    return { json, type: event.type, bytes: utf8Length(json) };
  } catch {
    return null;
  }
}

function encodeEvents(events: RRWebEvent[]): EncodedEvent[] {
  const out: EncodedEvent[] = [];
  for (const event of events) {
    const encoded = encodeEvent(event);
    if (encoded) out.push(encoded);
  }
  return out;
}

/**
 * Builds the JSON of a {@link BatchPayload} from pre-serialized events: the
 * document `JSON.stringify(batch)` would produce, without serializing any
 * event a second time.
 */
export function encodeBatch(head: BatchHead, events: EncodedEvent[]): EncodedBatch {
  const prefix = `{"session_id":${JSON.stringify(head.session_id)},"seq":${JSON.stringify(head.seq)},"events":[`;
  let suffix = ']';
  if (head.meta !== undefined) suffix += `,"meta":${JSON.stringify(head.meta)}`;
  if (head.markers !== undefined) suffix += `,"markers":${JSON.stringify(head.markers)}`;
  suffix += '}';
  let bytes = utf8Length(prefix) + utf8Length(suffix) + Math.max(0, events.length - 1);
  let snapshot = false;
  for (const e of events) {
    bytes += e.bytes;
    if (e.type === 2) snapshot = true;
  }
  const body = prefix + events.map((e) => e.json).join(',') + suffix;
  return { seq: head.seq, body, bytes, events: events.length, snapshot };
}

/**
 * Fits a final batch in the keepalive budget, measured in UTF-8 bytes (what
 * the browser counts), not UTF-16 characters. Keeps the newest events. When
 * that cut loses the latest full snapshot but the snapshot (with the meta
 * event before it) fits, the snapshot is kept, followed by the newest events
 * that still fit: a first batch without one is rejected, and a later one
 * replays far better from a fresh snapshot. Markers are dropped only if
 * nothing fits with them. Null when not even the batch head fits.
 */
export function trimForUnload(head: BatchHead, events: EncodedEvent[], maxBytes = UNLOAD_MAX_BYTES): EncodedBatch | null {
  const whole = encodeBatch(head, events);
  if (whole.bytes <= maxBytes) return whole;
  const heads: BatchHead[] = head.markers === undefined ? [head] : [head, { ...head, markers: undefined }];
  for (const h of heads) {
    const budget = maxBytes - encodeBatch(h, []).bytes;
    if (budget < 0) continue;
    let chosen = newestThatFit(events, budget);
    const snap = lastIndexOfType(events, 2);
    if (snap >= 0 && snap < events.length - chosen.length) {
      const anchor = snap > 0 && events[snap - 1].type === 4 ? snap - 1 : snap;
      const anchorEvents = events.slice(anchor, snap + 1);
      const anchorBytes = joinedBytes(anchorEvents);
      if (anchorBytes <= budget) chosen = anchorEvents.concat(newestThatFit(events.slice(snap + 1), budget - anchorBytes - 1));
    }
    // Markers crowding out every event: try again without them.
    if (chosen.length === 0 && events.length > 0 && h !== heads[heads.length - 1]) continue;
    const batch = encodeBatch(h, chosen);
    if (batch.bytes <= maxBytes) return batch;
  }
  return null;
}

/** The longest suffix of `events` whose comma-joined JSON fits `budget` bytes. */
function newestThatFit(events: EncodedEvent[], budget: number): EncodedEvent[] {
  let used = 0;
  let start = events.length;
  while (start > 0) {
    const cost = events[start - 1].bytes + (start === events.length ? 0 : 1);
    if (used + cost > budget) break;
    used += cost;
    start -= 1;
  }
  return events.slice(start);
}

function joinedBytes(events: EncodedEvent[]): number {
  return events.reduce((n, e) => n + e.bytes, 0) + Math.max(0, events.length - 1);
}

function lastIndexOfType(events: EncodedEvent[], type: number): number {
  for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === type) return i;
  return -1;
}

/** UTF-8 length of a string, as TextEncoder encodes it, without allocating. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i += 1;
    } else n += 3; // the rest of the BMP, and a lone surrogate (encoded as U+FFFD)
  }
  return n;
}

function heldBytes(batch: EncodedBatch): number {
  return batch.gzip ? batch.gzip.byteLength : batch.bytes;
}

/** Gzip with the browser's CompressionStream; null where it is missing or fails. */
export async function gzip(text: string): Promise<ArrayBuffer | null> {
  if (typeof CompressionStream !== 'function' || typeof Blob !== 'function' || typeof Response !== 'function') return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body?.error ?? response.statusText;
  } catch {
    return response.statusText;
  }
}

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}
