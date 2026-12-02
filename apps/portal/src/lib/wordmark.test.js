import { describe, expect, it } from 'vitest';
import { WM_GLYPHS, WM_ROWS, wmBand, wordmarkRuns } from './wordmark.js';

describe('wordmark', () => {
  it('has every glyph on the 19-row grid with even rows', () => {
    for (const [ch, rows] of Object.entries(WM_GLYPHS)) {
      expect(rows, ch).toHaveLength(WM_ROWS);
      expect(new Set(rows.map((r) => r.length)).size, ch).toBe(1);
    }
  });

  it('lays out nochaos with a 2-cell gap (1 before a serif letter)', () => {
    const { width, height, runs } = wordmarkRuns('nochaos');
    const widths = [...'nochaos'].map((c) => WM_GLYPHS[c][0].length);
    const gaps = [...'ochaos'].map((c) => (c === 'a' || c === 'r' ? 1 : 2));
    expect(width).toBe(widths.reduce((a, b) => a + b) + gaps.reduce((a, b) => a + b));
    expect(height).toBe(19);
    expect(runs.every((r) => r.x >= 0 && r.x + r.w <= width)).toBe(true);
  });

  it('reproduces omarchy.org letter widths and bands', () => {
    expect(wordmarkRuns('o').width).toBe(9);
    expect(wordmarkRuns('m').width).toBe(15);
    expect([0, 4, 5, 7, 11, 14, 18].map(wmBand)).toEqual(['crest', 'crest', 'hover', 'lit', 'mid', 'dim', 'dim']);
  });

  it('refuses letters it cannot draw', () => {
    expect(() => wordmarkRuns('xyz')).toThrow(/no wordmark glyph/);
  });
});
