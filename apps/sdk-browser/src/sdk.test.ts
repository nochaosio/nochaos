import { describe, expect, it, vi } from 'vitest';
import { MAX_QUEUED_BATCHES, Transport, classify, parseRetryAfter, type BatchPayload } from './transport';
import { generateSessionId, resumeOrCreateSessionId, storedSeq } from './index';
import { rate, stripQuery } from './vitals';

const batch = (seq: number): BatchPayload => ({ session_id: 'abcdefgh-1234', seq, events: [{ type: 2, timestamp: 1 }] });

describe('vitals', () => {
  it('rates with the Google thresholds', () => {
    expect(rate('LCP', 2500)).toBe('good');
    expect(rate('LCP', 2501)).toBe('needs-improvement');
    expect(rate('LCP', 4001)).toBe('poor');
    expect(rate('CLS', 0.26)).toBe('poor');
    expect(rate('INP', 150)).toBe('good');
  });
  it('strips query strings and fragments before anything leaves the page', () => {
    expect(stripQuery('https://a/b?token=secret#x')).toBe('https://a/b');
    expect(stripQuery('https://a/b')).toBe('https://a/b');
  });
});

describe('session id', () => {
  it('is a v4 uuid the collector accepts', () => {
    const id = generateSessionId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
  it('continues a recent session and starts a new one after the idle timeout', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    const first = resumeOrCreateSessionId(1000, 5000);
    expect(resumeOrCreateSessionId(1000, Date.now())).toBe(first);
    store.set('nochaos.session', JSON.stringify({ id: first, lastSeen: 0 }));
    expect(resumeOrCreateSessionId(1000, 5000)).not.toBe(first);
    vi.unstubAllGlobals();
  });
  it('continues the batch sequence on the next page and restarts it for a new session', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    const first = resumeOrCreateSessionId(1000, 5000);
    expect(storedSeq()).toBe(1);
    store.set('nochaos.session', JSON.stringify({ id: first, lastSeen: 4900, seq: 7 }));
    expect(resumeOrCreateSessionId(1000, 5000)).toBe(first);
    expect(storedSeq()).toBe(7);
    store.set('nochaos.session', JSON.stringify({ id: first, lastSeen: 0, seq: 7 }));
    resumeOrCreateSessionId(1000, 5000);
    expect(storedSeq()).toBe(1);
    vi.unstubAllGlobals();
  });
});

describe('transport', () => {
  it('classifies failures: permanent 4xx, retryable 408/429/5xx', () => {
    expect(classify(400, 'bad', null).permanent).toBe(true);
    expect(classify(401, 'key', null).permanent).toBe(true);
    expect(classify(409, 'closed', null).permanent).toBe(true);
    expect(classify(408, 'slow', null).permanent).toBe(false);
    expect(classify(429, 'quota', '300')).toMatchObject({ permanent: false, retryAfterMs: 300_000 });
    expect(classify(503, 'down', null).permanent).toBe(false);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('abc')).toBeUndefined();
  });

  it('posts to /v1/rum/events with a bearer key and drops a permanently rejected batch', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const responses = [new Response('{"error":"session is already closed"}', { status: 409 }), new Response('{}', { status: 202 })];
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return responses.shift() ?? new Response('{}', { status: 202 });
    });
    const dropped: number[] = [];
    const t = new Transport({ endpoint: 'https://ingest.example/', getApiKey: async () => 'oop_key', fetch: fetchFn as unknown as typeof fetch, onError: (_e, c) => dropped.push(c.droppedEvents) });
    t.enqueue(batch(1));
    t.enqueue(batch(2));
    await t.flush();
    expect(calls[0].url).toBe('https://ingest.example//v1/rum/events');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer oop_key');
    expect(calls[0].init.credentials).toBe('omit');
    expect(dropped).toEqual([1]); // seq 1 dropped (409), seq 2 accepted
    expect(t.pending).toBe(0);
  });

  it('keeps a transient failure queued and sheds the oldest batch when full', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 503 }));
    const dropped: number[] = [];
    const t = new Transport({ endpoint: 'https://ingest.example', getApiKey: async () => 'k', fetch: fetchFn as unknown as typeof fetch, onError: (_e, c) => dropped.push(c.droppedEvents) });
    t.enqueue(batch(1));
    await t.flush();
    expect(t.pending).toBe(1);
    for (let i = 2; i <= MAX_QUEUED_BATCHES + 1; i += 1) t.enqueue(batch(i));
    expect(t.pending).toBe(MAX_QUEUED_BATCHES);
    expect(dropped.length).toBeGreaterThan(0);
    expect(t.backoffDelay()).toBeGreaterThanOrEqual(1500);
  });
});
