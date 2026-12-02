import { describe, expect, it } from 'vitest';
import { statusBars } from './statusbars.js';

const H = 3600e3;
const iso = (ms) => new Date(ms).toISOString();

describe('status bars', () => {
  it('paints each slot by the worst state inside it', () => {
    const from = 0; const to = 4 * H;
    const tr = [{ from: 'ok', to: 'firing', at: iso(1.5 * H) }, { from: 'firing', to: 'ok', at: iso(1.6 * H) }];
    const { slots, uptime } = statusBars(tr, 'ok', { from, to, n: 4 });
    expect(slots.map((s) => s.state)).toEqual(['ok', 'firing', 'ok', 'ok']);
    expect(uptime).toBeCloseTo(1 - 0.1 / 4, 5);
  });
  it('uses the current state when nothing changed, and leaves time before the rule empty', () => {
    const { slots } = statusBars([], 'firing', { from: 0, to: 4 * H, n: 4, createdAt: iso(2 * H) });
    expect(slots.map((s) => s.state)).toEqual([null, null, 'firing', 'firing']);
  });
  it('starts from the state the first transition left', () => {
    const { slots } = statusBars([{ from: 'nodata', to: 'ok', at: iso(3.5 * H) }], 'ok', { from: 0, to: 4 * H, n: 4 });
    expect(slots.map((s) => s.state)).toEqual(['nodata', 'nodata', 'nodata', 'nodata']);
    expect(slots[3].state).toBe('nodata'); // worst inside the slot
  });
  it('never armed: no uptime, not a small percentage', () => {
    expect(statusBars([], 'nodata', { from: 0, to: 4 * H, n: 4 }).uptime).toBeNull();
    const { uptime } = statusBars([{ from: 'nodata', to: 'ok', at: iso(2 * H) }, { from: 'ok', to: 'firing', at: iso(3 * H) }], 'firing', { from: 0, to: 4 * H, n: 4 });
    expect(uptime).toBeCloseTo(0.5, 5);
  });
});

describe('status bars: the default state at creation', () => {
  it('is not counted as on time', () => {
    // created at 1 h, evaluator default ok until 1.01 h, then no data: never armed
    const t0 = Date.now() - 4 * H;
    const tr = [{ from: 'ok', to: 'nodata', at: new Date(t0 + 1.01 * H).toISOString() }];
    const r = statusBars(tr, 'nodata', { from: t0, to: t0 + 4 * H, n: 4, createdAt: new Date(t0 + 1 * H).toISOString() });
    expect(r.uptime).toBeNull();
    expect(r.slots.map((s) => s.state)).toEqual([null, 'nodata', 'nodata', 'nodata']);
  });
});

describe('status bars: rules older than the kept history', () => {
  it('trust the first recorded from state', () => {
    const now = Date.now();
    const tr = [{ from: 'ok', to: 'firing', at: new Date(now - 1 * H).toISOString() }];
    const r = statusBars(tr, 'firing', { from: now - 4 * H, to: now, n: 4, createdAt: new Date(now - 90 * 24 * H).toISOString() });
    expect(r.slots.map((s) => s.state)).toEqual(['ok', 'ok', 'ok', 'firing']);
  });
});
