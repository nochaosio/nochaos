import { describe, expect, it } from 'vitest';
import { approach, compact, curve, ease, particleRate } from './intake.js';

describe('live intake helpers', () => {
  it('emits more particles for more data, never none for a trickle, capped for a flood', () => {
    expect(particleRate(0)).toBe(0);
    expect(particleRate(0.2)).toBeGreaterThan(1);
    expect(particleRate(100)).toBeGreaterThan(particleRate(10));
    expect(particleRate(1e9)).toBe(36);
  });
  it('eases numbers towards their target and lands on it', () => {
    let v = 0;
    for (let i = 0; i < 120; i++) v = approach(v, 100, 1 / 60);
    expect(v).toBe(100);
    expect(approach(NaN, 7, 0.1)).toBe(7);
  });
  it('follows the curve from start to end', () => {
    expect(curve([0, 0], [5, 10], [10, 0], 0)).toEqual([0, 0]);
    expect(curve([0, 0], [5, 10], [10, 0], 1)).toEqual([10, 0]);
    expect([ease(0), ease(0.5), ease(1)]).toEqual([0, 0.5, 1]);
  });
  it('writes compact counts', () => {
    expect([compact(0), compact(9.5), compact(812), compact(1234), compact(4673775), compact(2.5e9)]).toEqual(['0', '9.5', '812', '1.23k', '4.67M', '2.50B']);
  });
});
