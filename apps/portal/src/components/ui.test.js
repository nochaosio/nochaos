import { describe, expect, it, vi } from 'vitest';
import { rowAction } from './ui.jsx';

const key = (k, same = true) => {
  const e = { key: k, preventDefault: vi.fn() };
  e.target = same ? 'row' : 'button';
  e.currentTarget = 'row';
  return e;
};

describe('rowAction', () => {
  it('makes the row focusable and clickable', () => {
    const fn = vi.fn();
    const p = rowAction(fn);
    expect(p.tabIndex).toBe(0);
    expect(p.className).toBe('clickable');
    p.onClick('click');
    expect(fn).toHaveBeenCalledWith('click');
  });

  it('activates on Enter and Space only, and not from controls inside the row', () => {
    const fn = vi.fn();
    const p = rowAction(fn);
    const enter = key('Enter');
    p.onKeyDown(enter);
    p.onKeyDown(key(' '));
    p.onKeyDown(key('a'));
    p.onKeyDown(key('Enter', false));
    expect(fn).toHaveBeenCalledTimes(2);
    expect(enter.preventDefault).toHaveBeenCalled();
  });
});
