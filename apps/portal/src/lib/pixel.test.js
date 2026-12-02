import { describe, expect, it } from 'vitest';
import { fieldCells, prng } from './pixel.js';

describe('pixel field', () => {
  it('is deterministic for a seed and stays in the grid', () => {
    expect(fieldCells(40, 10, { seed: 3 })).toEqual(fieldCells(40, 10, { seed: 3 }));
    expect(fieldCells(40, 10, { seed: 3 })).not.toEqual(fieldCells(40, 10, { seed: 4 }));
    for (const c of fieldCells(40, 10)) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x).toBeLessThan(40);
      expect(c.y).toBeLessThan(10);
      expect(['dim', 'mid', 'lit']).toContain(c.tone);
    }
  });

  it('frames the middle: edges are denser than the center', () => {
    const cells = fieldCells(100, 40, { seed: 1, density: 0.2 });
    const edge = cells.filter((c) => c.x < 15 || c.x >= 85).length;
    const mid = cells.filter((c) => c.x >= 35 && c.x < 65).length;
    expect(edge).toBeGreaterThan(mid);
  });

  it('prng stays in [0, 1)', () => {
    const r = prng(42);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
