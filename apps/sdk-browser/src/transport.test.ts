import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  COMPRESS_MIN_BYTES,
  MAX_QUEUED_BYTES,
  Transport,
  UNLOAD_MAX_BYTES,
  encodeBatch,
  encodeEvent,
  trimForUnload,
  utf8Length,
  type BatchHead,
  type EncodedEvent,
} from './transport';
import type { RRWebEvent } from './types';

const head: BatchHead = { session_id: 'abcdefgh-1234', seq: 3 };
const ev = (type: number, text = '', timestamp = 1): RRWebEvent => ({ type, timestamp, data: { text } });
const enc = (e: RRWebEvent): EncodedEvent => encodeEvent(e)!;
const bytesOf = (s: string) => new TextEncoder().encode(s).length;

type Call = { url: string; init: RequestInit };
function recordingFetch(status = 202) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response('{}', { status });
  });
  return { calls, fn: fn as unknown as typeof fetch };
}

async function bodyText(init: RequestInit): Promise<string> {
  const headers = init.headers as Record<string, string>;
  if (headers['Content-Encoding'] === 'gzip') return gunzipSync(Buffer.from(init.body as ArrayBuffer)).toString('utf8');
  return init.body as string;
}

describe('utf8Length', () => {
  it('matches TextEncoder, including multi-byte, astral and lone surrogates', () => {
    for (const s of ['', 'abc', 'ação', '日本語', '😀 emoji', 'a\ud800b', '\udc00', JSON.stringify({ s: 'ünïcödé 😀' })]) {
      expect(utf8Length(s)).toBe(bytesOf(s));
    }
  });
});

describe('encodeBatch', () => {
  it('produces the same document as JSON.stringify of the batch, with exact byte counts', () => {
    const events = [ev(4, 'meta'), ev(2, 'snapshot ção'), ev(3, '😀')];
    const full: BatchHead = {
      ...head,
      meta: { sdk: 's', sdk_version: '1', started_at: 'now', client: { user_agent: 'ua', screen: { width: 1, height: 2 }, language: 'pt', timezone: 'UTC' }, entry_url: 'https://x/' },
      markers: [{ t: 1, type: 'error', label: 'boom' }],
    };
    for (const h of [head, full]) {
      const batch = encodeBatch(h, events.map(enc));
      expect(JSON.parse(batch.body)).toEqual(JSON.parse(JSON.stringify({ ...h, events })));
      expect(batch.bytes).toBe(bytesOf(batch.body));
      expect(batch.snapshot).toBe(true);
      expect(batch.events).toBe(3);
    }
    expect(encodeBatch(head, []).body).toBe('{"session_id":"abcdefgh-1234","seq":3,"events":[]}');
  });

  it('skips an event that cannot be serialized instead of poisoning the batch', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(encodeEvent({ type: 3, timestamp: 1, data: cyclic })).toBeNull();
    expect(encodeEvent({ type: 3, timestamp: 1, data: { n: BigInt(1) } })).toBeNull();
  });
});

describe('trimForUnload', () => {
  it('sends the whole batch when it fits', () => {
    const events = [ev(2, 'x'), ev(3, 'y')].map(enc);
    expect(trimForUnload(head, events)?.events).toBe(2);
  });

  it('never exceeds the byte limit, counting multi-byte characters as bytes', () => {
    // 3 bytes per character: a character-length check would let this through at ~3x the limit.
    const events = Array.from({ length: 400 }, (_, i) => enc(ev(3, '日'.repeat(200), i)));
    const batch = trimForUnload(head, events)!;
    expect(batch.bytes).toBe(bytesOf(batch.body));
    expect(batch.bytes).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
    expect(batch.events).toBeGreaterThan(0);
    // The newest events are the ones kept.
    const kept = JSON.parse(batch.body).events as RRWebEvent[];
    expect(kept[kept.length - 1].timestamp).toBe(399);
    expect(kept[0].timestamp).toBe(400 - kept.length);
  });

  it('keeps the full snapshot (and its meta event) when newer events would crowd it out', () => {
    const events = [enc(ev(4, 'meta', 0)), enc(ev(2, 's'.repeat(20_000), 1)), ...Array.from({ length: 100 }, (_, i) => enc(ev(3, 'm'.repeat(1_000), 2 + i)))];
    const batch = trimForUnload(head, events)!;
    expect(batch.bytes).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
    const kept = JSON.parse(batch.body).events as RRWebEvent[];
    expect(kept[0].type).toBe(4);
    expect(kept[1].type).toBe(2);
    expect(kept[kept.length - 1].timestamp).toBe(101);
    expect(batch.snapshot).toBe(true);
  });

  it('falls back to the newest events when the snapshot alone is over the limit', () => {
    const events = [enc(ev(2, 's'.repeat(70_000), 0)), ...Array.from({ length: 10 }, (_, i) => enc(ev(3, 'm', 1 + i)))];
    const batch = trimForUnload(head, events)!;
    expect(batch.bytes).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
    expect(batch.events).toBe(10);
    expect(batch.snapshot).toBe(false);
  });

  it('drops markers before giving up, and returns null when not even the head fits', () => {
    const markers = Array.from({ length: 2_000 }, (_, i) => ({ t: i, type: 'custom' as const, label: 'x'.repeat(40) }));
    const batch = trimForUnload({ ...head, markers }, [enc(ev(3, 'm'))])!;
    expect(batch.bytes).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
    expect(JSON.parse(batch.body).markers).toBeUndefined();
    expect(batch.events).toBe(1);
    expect(trimForUnload(head, [enc(ev(3, 'm'))], 10)).toBeNull();
  });

  it('is what sendOnUnload posts, uncompressed and with keepalive', async () => {
    const { calls, fn } = recordingFetch();
    const t = new Transport({ endpoint: 'https://ingest.example', getApiKey: async () => 'k', fetch: fn });
    const events = Array.from({ length: 200 }, (_, i) => enc(ev(3, 'ção'.repeat(200), i)));
    t.sendOnUnload(head, events, 'Bearer k');
    expect(calls).toHaveLength(1);
    expect(calls[0].init.keepalive).toBe(true);
    expect((calls[0].init.headers as Record<string, string>)['Content-Encoding']).toBeUndefined();
    expect(bytesOf(calls[0].init.body as string)).toBeLessThanOrEqual(UNLOAD_MAX_BYTES);
  });
});

describe('compression', () => {
  const big = () => encodeBatch(head, [enc(ev(2, 'a'.repeat(COMPRESS_MIN_BYTES * 4)))]);

  it('gzips large bodies with Content-Encoding and sends the same JSON', async () => {
    const { calls, fn } = recordingFetch();
    const t = new Transport({ endpoint: 'https://ingest.example', getApiKey: async () => 'k', fetch: fn });
    const batch = big();
    const plain = batch.body;
    t.enqueue(batch);
    await t.flush();
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('gzip');
    expect(headers['Content-Type']).toBe('application/json');
    expect((calls[0].init.body as ArrayBuffer).byteLength).toBeLessThan(plain.length);
    expect(await bodyText(calls[0].init)).toBe(plain);
  });

  it('leaves small bodies, and every body when disabled, uncompressed', async () => {
    const { calls, fn } = recordingFetch();
    const small = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn });
    small.enqueue({ ...head, events: [ev(2, 'tiny')] });
    await small.flush();
    const off = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn, compress: false });
    off.enqueue(big());
    await off.flush();
    for (const c of calls) {
      expect((c.init.headers as Record<string, string>)['Content-Encoding']).toBeUndefined();
      expect(typeof c.init.body).toBe('string');
    }
  });

  it('falls back to plain JSON where CompressionStream is missing', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    try {
      const { calls, fn } = recordingFetch();
      const t = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn });
      t.enqueue(big());
      await t.flush();
      expect((calls[0].init.headers as Record<string, string>)['Content-Encoding']).toBeUndefined();
      expect(JSON.parse(calls[0].init.body as string).seq).toBe(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('compresses once and retries with the same bytes', async () => {
    vi.useFakeTimers();
    try {
      const bodies: unknown[] = [];
      const statuses = [503, 202];
      const fn = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
        bodies.push(init?.body);
        return new Response('{}', { status: statuses.shift() ?? 202 });
      }) as unknown as typeof fetch;
      const t = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn });
      t.enqueue(big());
      await t.flush();
      expect(t.pending).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      await t.flush();
      expect(t.pending).toBe(0);
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toBe(bodies[0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('offline queue', () => {
  it('caps the queue by bytes, dropping the oldest batches without a snapshot first', async () => {
    vi.useFakeTimers();
    try {
      let online = false;
      const seqs: number[] = [];
      const fn = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
        if (!online) return new Response('', { status: 503 });
        seqs.push(JSON.parse(init!.body as string).seq);
        return new Response('{}', { status: 202 });
      }) as unknown as typeof fetch;
      const dropped: number[] = [];
      const t = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn, compress: false, onError: (_e, c) => dropped.push(c.droppedEvents) });
      const chunk = 'x'.repeat(1024 * 1024);
      const snapshots = new Set([1, 4]);
      for (let seq = 1; seq <= 8; seq += 1) {
        t.enqueue(encodeBatch({ ...head, seq }, [enc(ev(snapshots.has(seq) ? 2 : 3, chunk))]));
        await t.flush();
      }
      expect(t.pendingBytes).toBeLessThanOrEqual(MAX_QUEUED_BYTES);
      expect(t.pending).toBe(4);
      expect(dropped).toEqual([1, 1, 1, 1]);
      online = true;
      await vi.advanceTimersByTimeAsync(30_000);
      await t.flush();
      // Both snapshot batches survived; the oldest plain ones (2, 3, 5, 6) were shed.
      expect(seqs).toEqual([1, 4, 7, 8]);
      expect(t.pendingBytes).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('always keeps the newest batch, even over the byte cap', () => {
    const fn = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    const t = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn, compress: false });
    t.enqueue(encodeBatch(head, [enc(ev(2, 'x'.repeat(MAX_QUEUED_BYTES + 10)))]));
    expect(t.pending).toBe(1);
  });

  it('removes the batch that was sent even when shedding reshuffled the queue meanwhile', async () => {
    let release: (r: Response) => void = () => undefined;
    const seqs: number[] = [];
    let first = true;
    const fn = vi.fn((_u: string | URL | Request, init?: RequestInit) => {
      seqs.push(JSON.parse(init!.body as string).seq);
      if (first) {
        first = false;
        return new Promise<Response>((r) => (release = r));
      }
      return Promise.resolve(new Response('{}', { status: 202 }));
    }) as unknown as typeof fetch;
    const t = new Transport({ endpoint: 'https://e', getApiKey: async () => 'k', fetch: fn, compress: false });
    const chunk = 'x'.repeat(2 * 1024 * 1024);
    t.enqueue(encodeBatch({ ...head, seq: 1 }, [enc(ev(3, chunk))]));
    await vi.waitFor(() => expect(seqs).toEqual([1]));
    t.enqueue(encodeBatch({ ...head, seq: 2 }, [enc(ev(3, chunk))]));
    t.enqueue(encodeBatch({ ...head, seq: 3 }, [enc(ev(3, chunk))])); // over 5 MiB: seq 2 is shed, not the in-flight seq 1
    release(new Response('{}', { status: 202 }));
    await t.flush();
    expect(seqs).toEqual([1, 3]);
    expect(t.pending).toBe(0);
    expect(t.pendingBytes).toBe(0);
  });
});
