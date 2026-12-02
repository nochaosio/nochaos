import { describe, expect, it } from 'vitest';
import { bytes, count, ms, pct, rate } from './format.js';

describe('format', () => {
  it('bytes', () => {
    expect(bytes(0)).toBe('0 B');
    expect(bytes(1536)).toBe('1.5 KB');
    expect(bytes(2 * 1024 ** 3)).toBe('2.0 GB');
  });
  it('pct', () => {
    expect(pct(0)).toBe('0%');
    expect(pct(0.0004)).toBe('<0.1%');
    expect(pct(0.052)).toBe('5.2%');
    expect(pct(0.5)).toBe('50%');
  });
  it('ms', () => {
    expect(ms(0)).toBe('—');
    expect(ms(4.25)).toBe('4.3 ms');
    expect(ms(250)).toBe('250 ms');
    expect(ms(2500)).toBe('2.50 s');
  });
  it('rate and count', () => {
    expect(rate(0.123)).toBe('0.12');
    expect(rate(1500)).toBe('1.5k');
    expect(count(1234567)).toBe('1.2M');
  });
});

describe('bytes below one', () => {
  it('stays in bytes instead of an undefined unit', () => {
    expect(bytes(0.5)).toMatch(/^[01] B$/);
    expect(bytes(512)).toBe('512 B');
    expect(bytes(0.5)).not.toMatch(/undefined/);
  });
});
