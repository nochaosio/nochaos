import { describe, expect, it } from 'vitest';
import { ApiError } from '../api.js';
import { PENDING_GAVE_UP, isPendingTrace, loadPendingTrace } from './tracepending.js';

const pending = () => new ApiError(404, 'trace is still being stored: retry in a few seconds', { error: 'x', pending: true });

function fakeClock() {
  let t = 0;
  const waits = [];
  return { now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; }, waits };
}

describe('loadPendingTrace', () => {
  it('retries a pending trace with backoff until it is stored', async () => {
    const c = fakeClock();
    const states = [];
    let calls = 0;
    const data = await loadPendingTrace(async () => {
      calls += 1;
      if (calls < 4) throw pending();
      return { trace: 'ok' };
    }, { now: c.now, sleep: c.sleep, onPending: (p) => states.push(p) });
    expect(data).toEqual({ trace: 'ok' });
    expect(c.waits).toEqual([1000, 2000, 3000]);
    expect(states).toEqual([true, true, true, false]);
  });

  it('gives up after 40 s with a message that does not only blame retention', async () => {
    const c = fakeClock();
    let calls = 0;
    const err = await loadPendingTrace(async () => { calls += 1; throw pending(); }, { now: c.now, sleep: c.sleep }).catch((e) => e);
    expect(err.status).toBe(404);
    expect(err.message).toBe(PENDING_GAVE_UP);
    expect(c.waits.reduce((a, b) => a + b, 0)).toBe(40_000);
    expect(c.waits.slice(0, 5)).toEqual([1000, 2000, 3000, 5000, 8000]);
    expect(calls).toBe(c.waits.length + 1);
  });

  it('does not retry the retention 404 or other errors', async () => {
    const c = fakeClock();
    for (const e of [new ApiError(404, 'trace not found (it may be older than your retention)', { error: 'x' }), new ApiError(502, 'bad gateway')]) {
      let calls = 0;
      const got = await loadPendingTrace(async () => { calls += 1; throw e; }, { now: c.now, sleep: c.sleep }).catch((x) => x);
      expect(got).toBe(e);
      expect(calls).toBe(1);
    }
    expect(c.waits).toEqual([]);
  });

  it('stops when the page moves on', async () => {
    const c = fakeClock();
    let cancelled = false;
    let calls = 0;
    const got = await loadPendingTrace(async () => { calls += 1; throw pending(); }, {
      now: c.now, sleep: async (ms) => { await c.sleep(ms); cancelled = true; }, isCancelled: () => cancelled,
    }).catch((e) => e);
    expect(isPendingTrace(got)).toBe(true);
    expect(calls).toBe(1);
  });
});
