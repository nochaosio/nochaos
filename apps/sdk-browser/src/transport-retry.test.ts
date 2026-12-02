import { afterEach, describe, expect, it, vi } from 'vitest';
import { RETRY_DELAYS_MS, Transport, UNLOAD_MAX_BYTES, classify, encodeEvent, parseRetryAfter, type BatchHead, type BatchPayload, type EncodedEvent } from './transport';

const batch = (seq: number, events = 1): BatchPayload => ({
  session_id: 'abcdefgh-1234',
  seq,
  events: Array.from({ length: events }, (_, i) => ({ type: 3, timestamp: i, data: { pad: 'x'.repeat(100) } })),
});

function unload(t: Transport, b: BatchPayload, authorization: string) {
  const { events, ...head } = b;
  t.sendOnUnload(head as BatchHead, events.map((e) => encodeEvent(e)).filter((e): e is EncodedEvent => e !== null), authorization);
}

type Call = { url: string; init: RequestInit };

function recorder(responses: Array<Response | Error> = []) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift() ?? new Response('{}', { status: 202 });
    if (next instanceof Error) throw next;
    return next;
  });
  return { calls, fetch: fetchFn as unknown as typeof fetch };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Transport retries', () => {
  it('treats a network error as transient and retries on the backoff timer', async () => {
    vi.useFakeTimers();
    const { calls, fetch } = recorder([new TypeError('Failed to fetch')]);
    const errors: Error[] = [];
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch, onError: (e) => errors.push(e) });
    t.enqueue(batch(1));
    await t.flush();
    expect(t.pending).toBe(1);
    expect(errors).toEqual([]); // transient: nothing reported as dropped

    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1]);
    await t.flush();
    expect(calls.length).toBe(2);
    expect(t.pending).toBe(0);
  });

  it('honours Retry-After before sending again', async () => {
    vi.useFakeTimers();
    const { calls, fetch } = recorder([new Response('{"error":"quota"}', { status: 429, headers: { 'Retry-After': '30' } })]);
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch });
    t.enqueue(batch(1));
    await t.flush();
    expect(t.pending).toBe(1);

    // A new batch while paused is queued, not sent.
    t.enqueue(batch(2));
    await t.flush();
    expect(calls.length).toBe(1);

    await vi.advanceTimersByTimeAsync(31_000);
    await t.flush();
    expect(calls.length).toBe(3);
    expect(t.pending).toBe(0);
  });

  it('flush waits for the drain already in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchFn = vi.fn(async () => {
      await gate;
      return new Response('{}', { status: 202 });
    });
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch: fetchFn as unknown as typeof fetch });
    t.enqueue(batch(1));
    const flushed = t.flush();
    expect(t.pending).toBe(1);
    release();
    await flushed;
    expect(t.pending).toBe(0);
  });

  it('keeps the backoff delay within the jittered window', () => {
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch: recorder().fetch });
    for (let i = 0; i < 50; i += 1) {
      const d = t.backoffDelay();
      expect(d).toBeGreaterThanOrEqual(RETRY_DELAYS_MS[0] * 0.5);
      expect(d).toBeLessThanOrEqual(RETRY_DELAYS_MS[0]);
    }
  });
});

describe('Transport error messages', () => {
  it('uses the JSON error, or the status text when the body is not JSON', async () => {
    const { fetch } = recorder([
      new Response('{"error":"invalid key"}', { status: 401 }),
      new Response('<html>', { status: 403, statusText: 'Forbidden' }),
    ]);
    const errors: string[] = [];
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch, onError: (e) => errors.push(e.message) });
    t.enqueue(batch(1));
    t.enqueue(batch(2));
    await t.flush();
    expect(errors).toEqual(['nochaos: collector returned 401: invalid key', 'nochaos: collector returned 403: Forbidden']);
  });
});

describe('Transport unload path', () => {
  it('sends with keepalive and trims an oversized batch to its latest events within the byte limit', () => {
    const { calls, fetch } = recorder();
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch });
    unload(t, batch(7, 1000), 'Bearer k');
    expect(calls.length).toBe(1);
    expect(calls[0].init.keepalive).toBe(true);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    const sent = JSON.parse(String(calls[0].init.body)) as BatchPayload;
    expect(sent.seq).toBe(7);
    expect(sent.events.length).toBeLessThan(1000);
    expect(sent.events[sent.events.length - 1].timestamp).toBe(999);
    expect(new TextEncoder().encode(String(calls[0].init.body)).length).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
  });

  it('keeps a small final batch whole', () => {
    const { calls, fetch } = recorder();
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch });
    unload(t, batch(1, 3), 'Bearer k');
    expect((JSON.parse(String(calls[0].init.body)) as BatchPayload).events.length).toBe(3);
  });

  it('closes the session at an encoded path', () => {
    const { calls, fetch } = recorder();
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch });
    t.closeSession('a/b c', 'https://shop.example/thanks', 'Bearer k');
    expect(calls[0].url).toBe('https://i.example/v1/rum/sessions/a%2Fb%20c/close');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ exit_url: 'https://shop.example/thanks' });
    expect(calls[0].init.credentials).toBe('omit');
  });

  it('swallows a synchronous fetch failure during unload', () => {
    const fetchFn = vi.fn(() => {
      throw new Error('page is gone');
    });
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch: fetchFn as unknown as typeof fetch });
    expect(() => unload(t, batch(1), 'Bearer k')).not.toThrow();
    expect(() => t.closeSession('s', 'u', 'Bearer k')).not.toThrow();
  });
});

describe('Transport identify', () => {
  it('posts the user and reports a failure without dropping events', async () => {
    const { calls, fetch } = recorder([new TypeError('offline')]);
    const reports: Array<[string, number]> = [];
    const t = new Transport({ endpoint: 'https://i.example', getApiKey: async () => 'k', fetch, onError: (e, c) => reports.push([e.message, c.droppedEvents]) });
    await t.identify('sess-1', { id: 'u1' });
    expect(calls[0].url).toBe('https://i.example/v1/rum/identify');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ session_id: 'sess-1', user: { id: 'u1' } });
    expect(reports).toEqual([['offline', 0]]);
  });
});

describe('Retry-After parsing', () => {
  it('reads seconds and HTTP dates', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    expect(parseRetryAfter('0')).toBe(0);
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:10 GMT')).toBe(10_000);
    // A date in the past means "now", never a negative delay.
    expect(parseRetryAfter('Wed, 31 Dec 2025 23:59:00 GMT')).toBe(0);
  });

  it('marks 5xx and 408 transient, other 4xx permanent', () => {
    expect(classify(500, '', null).permanent).toBe(false);
    expect(classify(404, '', null).permanent).toBe(true);
    expect(classify(413, '', null).permanent).toBe(true);
  });
});
