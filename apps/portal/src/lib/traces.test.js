import { describe, expect, it } from 'vitest';
import { durationParam } from './traces.js';

describe('trace search', () => {
  it('turns the min duration field into the API parameter', () => {
    expect(durationParam('')).toBe('');
    expect(durationParam('  ')).toBe('');
    expect(durationParam('300')).toBe('300ms');
    expect(durationParam('1.5')).toBe('1.5ms');
    expect(durationParam('300ms')).toBe('300ms');
    expect(durationParam(' 1.5S ')).toBe('1.5s');
    expect(durationParam('1m30s')).toBe('1m30s');
    expect(durationParam('250us')).toBe('250us');
    for (const bad of ['ms', '300x', '-5ms', '1.2.3s', 'abc', '5 ms s']) expect(durationParam(bad)).toBeNull();
  });
});
