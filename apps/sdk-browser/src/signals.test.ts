import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// rrweb needs a real DOM: `record` hands back a full snapshot and counts
// its starts and stops; the console plugin hands its callback to the test.
let emit: ((event: unknown) => void) | null = null;
let recordStarts = 0;
let recordStops = 0;
let listenersAtRecord: string[] = [];
let consoleCallback: ((payload: unknown) => void) | null = null;
vi.mock('rrweb', () => ({
  record: (options: { emit: (event: unknown) => void }) => {
    recordStarts += 1;
    listenersAtRecord = [...windowListeners.keys()];
    emit = options.emit;
    options.emit({ type: 2, timestamp: Date.now(), data: {} });
    return () => {
      recordStops += 1;
    };
  },
}));
vi.mock('@rrweb/rrweb-plugin-console-record', () => ({
  getRecordConsolePlugin: () => ({
    name: 'rrweb/console@1',
    options: {},
    observer: (cb: (payload: unknown) => void) => {
      consoleCallback = cb;
      return () => undefined;
    },
  }),
}));

const { Nochaos } = await import('./index');

type Call = { url: string; body: Record<string, unknown> };
type Ev = { type: number; data?: Record<string, unknown> };
const calls: Call[] = [];
const windowListeners = new Map<string, (event: unknown) => void>();
let ack = '{}';

class FakeXHR {
  status = 0;
  private listeners = new Map<string, () => void>();
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  fire(type: string) {
    this.listeners.get(type)?.();
  }
}
(FakeXHR.prototype as unknown as { open: () => void; send: () => void }).open = function () {};
(FakeXHR.prototype as unknown as { open: () => void; send: () => void }).send = function () {};

beforeEach(() => {
  calls.length = 0;
  windowListeners.clear();
  recordStarts = 0;
  recordStops = 0;
  consoleCallback = null;
  ack = '{}';
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 720,
    XMLHttpRequest: FakeXHR,
    addEventListener: (t: string, fn: (event: unknown) => void) => windowListeners.set(t, fn),
    removeEventListener: () => undefined,
  });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('navigator', { userAgent: 'test', language: 'en' });
  vi.stubGlobal('location', { href: 'https://shop.example/' });
  vi.stubGlobal('history', {
    pushState(_s: unknown, _t: string, url: string) {
      location.href = new URL(url, location.href).href;
    },
    replaceState(_s: unknown, _t: string, url: string) {
      location.href = new URL(url, location.href).href;
    },
  });
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(ack, { status: 202 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  emit = null;
});

const init = (overrides: Record<string, unknown> = {}) =>
  Nochaos.init({ endpoint: 'https://ingest.example', apiKey: 'oop_k', recordWebVitals: false, recordNetwork: false, recordConsole: false, ...overrides })!;
const events = () => calls.filter((c) => c.url.endsWith('/v1/rum/events')).flatMap((c) => c.body.events as Ev[]);

describe('uncaught errors are counted once (RUM-03)', () => {
  it('marks the console plugin copy of an uncaught error, not a later console.error', async () => {
    const recorder = init({ recordNetwork: true, recordConsole: true });
    // The SDK's listener is registered before rrweb's, so it runs first.
    expect(listenersAtRecord).toContain('error');
    windowListeners.get('error')!({ message: 'Uncaught Error: boom' });
    emit!({ type: 6, timestamp: Date.now(), data: { plugin: 'rrweb/console@1', payload: { level: 'error', payload: ['"Uncaught Error: boom"'], trace: [] } } });
    await new Promise((r) => setTimeout(r, 0));
    emit!({ type: 6, timestamp: Date.now(), data: { plugin: 'rrweb/console@1', payload: { level: 'error', payload: ['"qa console error"'], trace: [] } } });
    await recorder.flush();
    const consoles = events().filter((e) => e.type === 6);
    expect((consoles[0].data!.payload as { uncaught?: boolean }).uncaught).toBe(true);
    expect((consoles[1].data!.payload as { uncaught?: boolean }).uncaught).toBeUndefined();
    expect(calls[0].body.markers).toEqual([expect.objectContaining({ type: 'error', label: 'Uncaught Error: boom' })]);
    await recorder.stop();
  });
});

describe('XMLHttpRequest (RUM-04)', () => {
  it('records status and timing like fetch, 0 for a request that never completed', async () => {
    const recorder = init({ recordNetwork: true });
    const ok = new (window as unknown as { XMLHttpRequest: typeof FakeXHR }).XMLHttpRequest() as FakeXHR & { open: (m: string, u: string) => void; send: () => void };
    ok.open('get', '/api/orders');
    ok.send();
    ok.status = 503;
    ok.fire('loadend');
    const failed = new FakeXHR() as FakeXHR & { open: (m: string, u: string) => void; send: () => void };
    failed.open('POST', 'http://127.0.0.1:9/api');
    failed.send();
    failed.fire('loadend');
    const own = new FakeXHR() as FakeXHR & { open: (m: string, u: string) => void; send: () => void };
    own.open('POST', 'https://ingest.example/v1/rum/events');
    own.send();
    own.fire('loadend');
    await recorder.flush();
    const requests = events()
      .filter((e) => e.type === 6 && e.data!.plugin === 'rrweb/network@1')
      .flatMap((e) => (e.data!.payload as { requests: Array<Record<string, unknown>> }).requests);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ type: 'xhr', method: 'GET', url: '/api/orders', status: 503 });
    expect(typeof requests[0].start_time).toBe('number');
    expect(requests[1]).toMatchObject({ method: 'POST', url: 'http://127.0.0.1:9/api', status: 0 });
    await recorder.stop();
  });
});

describe('attributes set after the first batch (RUM-05)', () => {
  it('ride in the next batch', async () => {
    const recorder = init();
    await recorder.flush();
    expect(calls).toHaveLength(1);
    recorder.setAttributes({ etapa: 'pos-lote' });
    emit!({ type: 3, timestamp: Date.now(), data: {} });
    await recorder.flush();
    expect(calls).toHaveLength(2);
    expect((calls[1].body.meta as { attributes: Record<string, string> }).attributes).toEqual({ etapa: 'pos-lote' });
    await recorder.stop();
  });
});

describe('soft navigations (RUM-02)', () => {
  it('emits a navigation per route change, once per url, query and fragment stripped', async () => {
    const recorder = init();
    history.pushState({}, '', '/produtos?page=1');
    history.replaceState({}, '', '/produtos?page=2'); // same route: not a page view
    history.pushState({}, '', '/produtos/42');
    location.href = 'https://shop.example/produtos';
    windowListeners.get('popstate')!({});
    location.href = 'https://shop.example/produtos#reviews';
    windowListeners.get('hashchange')!({});
    await recorder.flush();
    const urls = events()
      .filter((e) => e.type === 5 && e.data!.tag === 'nochaos/navigation@1')
      .map((e) => (e.data!.payload as { url: string }).url);
    expect(urls).toEqual(['https://shop.example/produtos', 'https://shop.example/produtos/42', 'https://shop.example/produtos']);
    await recorder.stop();
  });
});

describe('plans without replay (RUM-08)', () => {
  it('stops the DOM recording once the collector says replay is off, and the next page starts without it', async () => {
    ack = '{"replay":false}';
    const first = init({ recordConsole: true });
    expect(recordStarts).toBe(1);
    await first.flush();
    expect(recordStops).toBe(1);
    // Console errors keep flowing without rrweb.
    expect(consoleCallback).not.toBeNull();
    consoleCallback!({ level: 'error', payload: ['"after"'], trace: [] });
    await first.flush();
    expect(events().at(-1)).toMatchObject({ type: 6, data: { plugin: 'rrweb/console@1' } });

    // The next page load of the same session: no recording at all.
    calls.length = 0;
    const second = init({ recordConsole: true });
    expect(second.sessionId).toBe(first.sessionId);
    expect(recordStarts).toBe(1);
    await second.flush();
    const sent = events();
    expect(sent.some((e) => e.type === 2)).toBe(false);
    expect(sent[0]).toMatchObject({ type: 4, data: { href: 'https://shop.example/', width: 1280, height: 720 } });
    await second.stop();
  });

  it('keeps recording when the plan has replay', async () => {
    ack = '{"replay":true}';
    const recorder = init();
    await recorder.flush();
    expect(recordStops).toBe(0);
    await recorder.stop();
  });
});
