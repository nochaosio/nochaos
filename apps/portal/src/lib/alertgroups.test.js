import { describe, expect, it } from 'vitest';
import { groupCounts, groupOf, groupRules } from './alertgroups.js';

const r = (name, enabled, state) => ({ name, enabled, status: state ? { state } : null });

describe('alert groups', () => {
  it('puts each rule where it needs attention, worst first', () => {
    const rules = [r('b', true, 'ok'), r('a', false, 'firing'), r('c', true, 'firing'), r('d', true, 'nodata'), r('e', true, null), r('f', true, 'pending')];
    expect(groupRules(rules).map((g) => [g.key, g.rows.map((x) => x.name).join('')])).toEqual([
      ['firing', 'c'], ['pending', 'f'], ['problem', 'd'], ['new', 'e'], ['ok', 'b'], ['off', 'a'],
    ]);
    expect(groupOf(r('x', false, 'firing'))).toBe('off'); // a disabled rule never counts as firing
    expect(groupCounts(rules)).toEqual({ firing: 1, pending: 1, problem: 1, new: 1, ok: 1, off: 1 });
  });
});

describe('alert page summary', () => {
  it('answers is anything wrong, in one line', async () => {
    const { alertSummary, tabOf } = await import('./alertgroups.js');
    const r = (name, enabled, state) => ({ name, enabled, status: state ? { state } : null });
    expect(alertSummary([r('a', true, 'ok'), r('b', false, null)])).toMatchObject({ tone: 'ok', title: 'Nothing is firing', detail: '1 rule on, 1 off.' });
    expect(alertSummary([r('a', true, 'firing'), r('b', true, 'ok')])).toMatchObject({ tone: 'error', title: '1 alert firing' });
    expect(alertSummary([r('a', false, null)])).toMatchObject({ tone: 'idle', title: 'Every rule is off' });
    expect([tabOf(r('a', true, 'firing')), tabOf(r('a', true, 'ok')), tabOf(r('a', false, 'ok')), tabOf(r('a', true, 'nodata'))]).toEqual(['attention', 'watching', 'off', 'attention']);
  });
});
