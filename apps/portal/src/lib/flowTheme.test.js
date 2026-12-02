import { describe, expect, it } from 'vitest';
import { flowVars, isLight } from './flowTheme.js';

describe('flow lab theme', () => {
  it('maps the portal tokens to the lab tokens, with fallbacks', () => {
    const portal = { '--bg': '#fff', '--bar': '#eee', '--border': '#ccc', '--text': '#111', '--text-3': '#666', '--c1': '#06c', '--brand': '#a0a', '--ok': '#0a0', '--error': '#c00', '--warn': '#ca0' };
    const v = flowVars((t) => portal[t]);
    expect(v['--bg']).toBe('#fff');
    expect(v['--bg-deep']).toBe('#eee'); // no --desk: falls back to --bar
    expect(v['--panel']).toBe('#eee');
    expect(v['--line-strong']).toBe('#ccc');
    expect(v['--violet']).toBe('#a0a');
    expect(v['--red']).toBe('#c00');
  });
  it('tells light from dark backgrounds', () => {
    expect(isLight('#f2ecbc')).toBe(true);
    expect(isLight('#1f1f28')).toBe(false);
    expect(isLight('rgb(250, 250, 250)')).toBe(true);
  });
});
