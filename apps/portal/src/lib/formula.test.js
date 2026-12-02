import { describe, expect, it } from 'vitest';
import { evalFormula, evalTree, formulaError, formulaRefs, parseFormula } from './formula.js';

describe('formulas', () => {
  it('follows precedence and parentheses', () => {
    const v = (f, vals = {}) => evalTree(parseFormula(f), vals);
    expect(v('A / B * 100', { A: 1, B: 4 })).toBe(25);
    expect(v('(A + B) / 2', { A: 1, B: 3 })).toBe(2);
    expect(v('-A + 10', { A: 3 })).toBe(7);
    expect(v('A / B', { A: 1, B: 0 })).toBeNull();
    expect(v('A + 1', {})).toBeNull();
  });
  it('lists the letters and reports errors', () => {
    expect([...formulaRefs(parseFormula('A / (B + A)'))]).toEqual(['A', 'B']);
    expect(formulaError('A / C', ['A', 'B'])).toBe('no query C');
    expect(formulaError('A +', ['A'])).toMatch(/ends too early/);
    expect(formulaError('A $ B', ['A', 'B'])).toMatch(/unexpected/);
    expect(formulaError('1 + 2', ['A'])).toMatch(/at least one/);
    expect(formulaError('', ['A'])).toBe('');
  });
  it('pairs series by name and points by time', () => {
    const A = [{ name: 'api', points: [[1, 2], [2, 4]] }, { name: 'web', points: [[1, 1], [2, 0]] }];
    const B = [{ name: 'web', points: [[1, 10], [2, 10]] }, { name: 'api', points: [[1, 4], [2, 0]] }];
    expect(evalFormula('A / B * 100', { A, B })).toEqual([
      { name: 'api', labels: undefined, points: [[1, 50]] },
      { name: 'web', labels: undefined, points: [[1, 10], [2, 0]] },
    ]);
  });
  it('uses a single series against every series of the other query', () => {
    const A = [{ name: 'api', points: [[1, 2]] }, { name: 'web', points: [[1, 6]] }];
    const B = [{ name: 'total', points: [[1, 8]] }];
    expect(evalFormula('A / B', { A, B }).map((s) => s.points[0][1])).toEqual([0.25, 0.75]);
    expect(evalFormula('B * 2', { A, B }, 'double')).toEqual([{ name: 'double', labels: undefined, points: [[1, 16]] }]);
  });
  it('answers nothing when a query has no data', () => {
    expect(evalFormula('A / B', { A: [{ name: 'x', points: [[1, 1]] }], B: [] })).toEqual([]);
  });
});
