import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// rrweb needs a real DOM; the recorder only needs its `record` to hand back
// a full snapshot and a stop function.
let emitSnapshot: ((event: unknown) => void) | null = null;
let recordOptions: Record<string, unknown> = {};
vi.mock('rrweb', () => ({
  record: (options: { emit: (event: unknown) => void }) => {
    recordOptions = options;
    emitSnapshot = options.emit;
    options.emit({ type: 2, timestamp: Date.now(), data: {} });
    return () => undefined;
  },
}));
vi.mock('@rrweb/rrweb-plugin-console-record', () => ({ getRecordConsolePlugin: () => ({}) }));

const { Nochaos, FIRST_FLUSH_MS } = await import('./index');

type Call = { url: string; body: Record<string, unknown> };
const calls: Call[] = [];
const listeners = { add: () => undefined, remove: () => undefined };

beforeEach(() => {
  calls.length = 0;
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720, addEventListener: listeners.add, removeEventListener: listeners.remove });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: listeners.add, removeEventListener: listeners.remove });
  vi.stubGlobal('navigator', { userAgent: 'test', language: 'en' });
  vi.stubGlobal('location', { href: 'https://shop.example/cart' });
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response('{}', { status: 202 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  emitSnapshot = null;
});

const init = () => Nochaos.init({ endpoint: 'https://ingest.example', apiKey: 'oop_k', recordWebVitals: false, recordNetwork: false, recordConsole: false })!;

describe('identify', () => {
  it('rides in the first batch when called before anything was sent', async () => {
    const recorder = init();
    recorder.identify({ id: 'u-42', email: 'ana@example.com' });
    expect(calls).toHaveLength(0);
    await recorder.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://ingest.example/v1/rum/events');
    expect((calls[0].body.meta as { user: unknown }).user).toEqual({ id: 'u-42', email: 'ana@example.com' });
    await recorder.stop();
  });

  it('drains the queued events before posting to /identify once the session exists', async () => {
    const recorder = init();
    await recorder.flush();
    expect(calls).toHaveLength(1);
    emitSnapshot?.({ type: 3, timestamp: Date.now(), data: {} });
    recorder.identify({ id: 'u-42' });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1].url).toBe('https://ingest.example/v1/rum/events');
    expect(calls[1].body.seq).toBe(2);
    expect(calls[2].url).toBe('https://ingest.example/v1/rum/identify');
    expect(calls[2].body).toEqual({ session_id: recorder.sessionId, user: { id: 'u-42' } });
    await recorder.stop();
  });
});

describe('recording options', () => {
  it('samples pointer, scroll and input streams', async () => {
    const recorder = init();
    expect(recordOptions.sampling).toEqual({ mousemove: 50, scroll: 150, input: 'last' });
    await recorder.stop();
  });
});

describe('first batch', () => {
  // A visitor who clicks a link within the flush interval lost the whole
  // first page: its only batch left from pagehide and Chrome drops the CORS
  // preflight of a keepalive request with the page (onboarding/browser-rum, 05/11).
  it('goes out shortly after recording starts, not at the first interval', async () => {
    vi.useFakeTimers();
    try {
      const recorder = init();
      expect(calls).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(FIRST_FLUSH_MS);
      expect(calls).toHaveLength(1);
      expect(calls[0].body.seq).toBe(1);
      expect(calls[0].body.meta).toBeTruthy();
      await recorder.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
