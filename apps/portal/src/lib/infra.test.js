import { describe, expect, it } from 'vitest';
import { cores, hostStatus, level, matches } from './infra.js';

describe('infra helpers', () => {
  it('maps utilization to levels', () => {
    expect(level(0.5)).toBe('ok');
    expect(level(0.8)).toBe('warn');
    expect(level(0.95)).toBe('error');
    expect(level(NaN)).toBe('ok');
  });
  it('formats cores', () => {
    expect(cores(0.25)).toBe('250m');
    expect(cores(1.5)).toBe('1.50');
    expect(cores(0)).toBe('0');
  });
  it('filters text', () => {
    expect(matches('WEB', 'web-01', 'linux')).toBe(true);
    expect(matches('', 'x')).toBe(true);
    expect(matches('db', 'web-01', null)).toBe(false);
  });
  it('summarizes host status', () => {
    expect(hostStatus({ up: false })[1]).toBe('Not reporting');
    expect(hostStatus({ up: true, cpu: 0.2, memory: 0.3, disk: 0.92 })[0]).toBe('error');
    expect(hostStatus({ up: true, cpu: 0.2, memory: 0.3, disk: 0.4 })[1]).toBe('Healthy');
  });
});
