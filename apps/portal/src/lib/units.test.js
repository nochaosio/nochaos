import { describe, expect, it } from 'vitest';
import { formatValue, panelFormatter, UNITS } from './units.js';

describe('formatValue', () => {
  it('formats every unit', () => {
    expect(formatValue(1234.5, 'short')).toBe('1.23k');
    expect(formatValue(42.123, 'percent')).toBe('42.1%');
    expect(formatValue(0.0425, 'percentunit')).toBe('4.25%');
    expect(formatValue(1500, 'ms')).toBe('1.5 s');
    expect(formatValue(0.25, 'ms')).toBe('250 µs');
    expect(formatValue(90, 's')).toBe('1.5 min');
    expect(formatValue(5000, 'us')).toBe('5 ms');
    expect(formatValue(1536, 'bytes')).toBe('1.5 KiB');
    expect(formatValue(3 * 1024 ** 2, 'Bps')).toBe('3 MiB/s');
    expect(formatValue(2.5e6, 'bps')).toBe('2.5 Mb/s');
    expect(formatValue(12.34, 'reqps')).toBe('12.3 req/s');
    expect(formatValue(12.34, 'reqps', { compact: true })).toBe('12.3');
    expect(formatValue(7, 'ops')).toBe('7 ops/s');
    expect(formatValue(1234.5, 'currency', { suffix: '$' })).toBe('$1,234.50');
    expect(formatValue(25000, 'currency', { suffix: 'R$ ' })).toBe('R$ 25k');
    expect(formatValue(3, 'suffix', { suffix: 'pods' })).toBe('3 pods');
    expect(formatValue(1234, '')).toBe('1,234');
    expect(formatValue(0.000123, '')).toBe('0.00012');
  });
  it('respects decimals', () => {
    expect(formatValue(42.123, 'percent', { decimals: 0 })).toBe('42%');
    expect(formatValue(3.14159, '', { decimals: 3 })).toBe('3.142');
    expect(formatValue(1500, 'ms', { decimals: 2 })).toBe('1.50 s');
  });
  it('shows the no value text', () => {
    expect(formatValue(null, 'ms')).toBe('—');
    expect(formatValue(NaN, '', { noValue: 'n/a' })).toBe('n/a');
    expect(panelFormatter({ unit: 'percent', decimals: 1, no_value: 'none' })(null)).toBe('none');
  });
  it('lists unique unit ids', () => {
    const ids = UNITS.map(([u]) => u);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
