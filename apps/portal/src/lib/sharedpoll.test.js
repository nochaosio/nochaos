import { describe, expect, it } from 'vitest';
import { FRESH_MS, createSharedPoll } from './sharedpoll.js';

function harness({ visible = true } = {}) {
  let clock = 0;
  let nextTimer = 0;
  const timers = new Map();
  const env = {
    now: () => clock,
    setInterval: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearInterval: (id) => timers.delete(id),
    visible: () => h.visible,
  };
  const h = {
    visible,
    timers,
    advance: (ms) => { clock += ms; },
    tick: () => { for (const t of [...timers.values()]) t.fn(); },
    env,
  };
  return h;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createSharedPoll', () => {
  it('fetches once for consumers that mount together and polls at the fastest interval', async () => {
    const h = harness();
    let calls = 0;
    const store = createSharedPoll(async () => ({ n: ++calls }), h.env);
    const stopShell = store.poll(30000);
    const stopOverview = store.poll(30000);
    await flush();
    expect(calls).toBe(1);
    expect(store.getState()).toEqual({ data: { n: 1 }, error: null, loading: false });
    expect(store.interval()).toBe(30000);

    // The alerts page asks for 15 s: one timer, at 15 s.
    h.advance(FRESH_MS - 1);
    const stopAlerts = store.poll(15000);
    await flush();
    expect(calls).toBe(1); // the answer from a moment ago is reused
    expect(store.interval()).toBe(15000);
    expect(h.timers.size).toBe(1);

    stopAlerts();
    expect(store.interval()).toBe(30000);
    stopShell();
    stopOverview();
    expect(store.interval()).toBe(0);
    expect(h.timers.size).toBe(0);
  });

  it('refetches on a later mount, and on each visible tick only', async () => {
    const h = harness();
    let calls = 0;
    const store = createSharedPoll(async () => ++calls, h.env);
    const stop = store.poll(30000);
    await flush();
    h.advance(FRESH_MS + 1);
    const stop2 = store.poll(30000);
    await flush();
    expect(calls).toBe(2);
    h.tick();
    await flush();
    expect(calls).toBe(3);
    h.visible = false;
    h.tick();
    await flush();
    expect(calls).toBe(3);
    stop();
    stop2();
  });

  it('notifies subscribers, dedupes concurrent refreshes and keeps data on error', async () => {
    const h = harness();
    const answers = [Promise.resolve('a'), Promise.reject(new Error('down'))];
    let calls = 0;
    const store = createSharedPoll(() => { calls += 1; return answers.shift(); }, h.env);
    const seen = [];
    const unsub = store.subscribe(() => seen.push(store.getState()));
    await Promise.all([store.refresh(), store.refresh()]);
    expect(calls).toBe(1);
    expect(store.getState().data).toBe('a');
    await store.refresh();
    expect(store.getState()).toMatchObject({ data: 'a', loading: false });
    expect(store.getState().error.message).toBe('down');
    expect(seen.length).toBeGreaterThan(0);
    unsub();
    const before = seen.length;
    await store.refresh().catch(() => {});
    expect(seen.length).toBe(before);
  });
});
