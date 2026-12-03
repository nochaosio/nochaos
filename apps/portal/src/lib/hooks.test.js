import { describe, expect, it } from 'vitest';
import { syncParam } from './hooks.js';

// useParamState keeps the typed value locally; the URL (committed by the
// router in a transition) only replaces it when changed from outside.
describe('syncParam', () => {
  it('a URL value this hook wrote is not an outside change, and drops the older writes', () => {
    expect(syncParam(['s6', 's6b', 's6b1'], 's6b')).toEqual({ written: ['s6b1'], external: false });
  });

  it('the URL caught up: nothing left pending', () => {
    expect(syncParam(['a', 'ab'], 'ab')).toEqual({ written: [], external: false });
  });

  it('the same value written twice (typed, erased, typed): the last one counts', () => {
    expect(syncParam(['a', 'ab', 'a'], 'a')).toEqual({ written: [], external: false });
  });

  it('a value it never wrote (back button, a link) is an outside change', () => {
    expect(syncParam(['a', 'ab'], 'other')).toEqual({ written: [], external: true });
  });

  it('on first render, the URL value it starts from is an outside change, so local state takes it', () => {
    expect(syncParam([], 'x')).toEqual({ written: [], external: true });
  });
});
