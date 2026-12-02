import { describe, expect, it } from 'vitest';
import { applyOrder, isCustom, moveId } from './navorder.js';

describe('menu order', () => {
  const id = (x) => x;
  it('sorts by the saved ids, new ones at the end, removed ones dropped', () => {
    expect(applyOrder(['home', 'respond', 'apm', 'logs'], ['apm', 'home', 'gone'], id)).toEqual(['apm', 'home', 'respond', 'logs']);
    expect(applyOrder(['a', 'b'], [], id)).toEqual(['a', 'b']);
  });
  it('moves one id', () => {
    expect(moveId(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveId(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveId(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
  it('knows when the order is the default', () => {
    expect(isCustom({ groups: [], items: {} })).toBe(false);
    expect(isCustom({ groups: ['apm'], items: {} })).toBe(true);
    expect(isCustom({ groups: [], items: { apm: ['/traces'] } })).toBe(true);
  });
});
