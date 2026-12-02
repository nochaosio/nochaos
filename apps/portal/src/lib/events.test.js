import { describe, expect, it } from 'vitest';
import { flatten, level } from './events.js';

describe('event helpers', () => {
  it('maps statuses to four levels', () => {
    expect(level('CRITICAL')).toBe('error');
    expect(level('warn')).toBe('warning');
    expect(level('ok')).toBe('success');
    expect(level('')).toBe('info');
    expect(level(undefined)).toBe('info');
  });
  it('flattens nested attributes with dotted keys', () => {
    expect(flatten({ a: 1, b: { c: 'x', d: { e: true } }, tags: ['t1', 't2'] })).toEqual([
      ['a', '1'], ['b.c', 'x'], ['b.d.e', 'true'], ['tags', 't1, t2'],
    ]);
  });
});
