import { describe, expect, it } from 'vitest';
import { menuPosition } from './popover.js';

describe('menuPosition', () => {
  const vp = { width: 1440, height: 900 };
  const rect = { left: 969, right: 1169, top: 163, bottom: 197 };
  it('opens 8 px under the trigger, aligned to its right edge by default', () => {
    expect(menuPosition(rect, vp)).toEqual({ top: 205, left: 'auto', right: 271, maxHeight: 560, maxWidth: 1416 });
  });
  it('aligns to the left edge for align=start', () => {
    expect(menuPosition(rect, vp, 'start')).toMatchObject({ left: 969, right: 'auto' });
  });
  it('never leaves the viewport: shrinks to what fits below and keeps a margin from the edges', () => {
    const low = menuPosition({ left: 0, right: 1438, top: 800, bottom: 830 }, vp);
    expect(low.maxHeight).toBe(120);
    expect(low.right).toBe(12);
    expect(menuPosition({ left: 2, right: 40, top: 0, bottom: 30 }, vp, 'start').left).toBe(12);
    expect(menuPosition({ left: 0, right: 100, top: 0, bottom: 300 }, vp).maxHeight).toBe(560);
  });
  it('on a phone, a right-aligned panel wider than the room left of the trigger is pinned to the left margin', () => {
    const phone = { width: 390, height: 844 };
    const leftTrigger = { left: 16, right: 186, top: 200, bottom: 236 };
    expect(menuPosition(leftTrigger, phone, 'end', 260)).toMatchObject({ left: 12, right: 'auto', maxWidth: 366 });
    // a right-side trigger keeps its alignment
    expect(menuPosition({ left: 300, right: 374, top: 0, bottom: 40 }, phone, 'end', 200)).toMatchObject({ left: 'auto', right: 16 });
    // a start-aligned panel near the right edge is pulled back inside
    expect(menuPosition({ left: 300, right: 374, top: 0, bottom: 40 }, phone, 'start', 200).left).toBe(178);
    // a panel wider than the screen is capped
    expect(menuPosition(leftTrigger, phone, 'end', 600).maxWidth).toBe(366);
  });
});
