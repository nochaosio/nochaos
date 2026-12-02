import { describe, expect, it } from 'vitest';
import { bottomOf, clampLayout, collides, compact, freeSpot, fromPx, moveItem, packLegacy, resizeItem, sectionsOf, toPx, widthOf } from './grid.js';

const item = (id, x, y, w, h) => ({ id, layout: { x, y, w, h } });
const noOverlap = (items) => items.every((a, i) => items.every((b, j) => i === j || !collides(a.layout, b.layout)));

describe('packLegacy', () => {
  it('turns width 1/2/3 into layouts, line by line, as tall as the tallest panel', () => {
    const out = packLegacy([
      { id: 'a', width: 3, viz: 'number' }, { id: 'b', width: 3, viz: 'number' }, { id: 'c', width: 3, viz: 'gauge' },
      { id: 'd', width: 2, viz: 'area' },
      { id: 'e', width: 1, viz: 'line' }, { id: 'f', width: 1, viz: 'text' },
      { id: 'g', viz: 'table' },
    ]);
    expect(out.map((p) => p.layout)).toEqual([
      { x: 0, y: 0, w: 8, h: 6 }, { x: 8, y: 0, w: 8, h: 6 }, { x: 16, y: 0, w: 8, h: 6 },
      { x: 0, y: 6, w: 24, h: 8 },
      { x: 0, y: 14, w: 12, h: 8 }, { x: 12, y: 14, w: 12, h: 8 },
      { x: 0, y: 22, w: 12, h: 8 },
    ]);
  });
  it('packs each row section on its own and keeps existing layouts', () => {
    const out = packLegacy([
      { id: 'a', width: 1, viz: 'number', layout: { x: 0, y: 0, w: 24, h: 3 } },
      { id: 'b', width: 1, viz: 'number' },
      { id: 'c', width: 2, viz: 'line', row: 'r1' },
    ]);
    expect(out[0].layout).toEqual({ x: 0, y: 0, w: 24, h: 3 });
    expect(out[1].layout).toEqual({ x: 0, y: 3, w: 12, h: 4 });
    expect(out[2].layout).toEqual({ x: 0, y: 0, w: 24, h: 8 });
  });
  it('does not change the input', () => {
    const p = [{ id: 'a', width: 1, viz: 'line' }];
    packLegacy(p);
    expect(p[0].layout).toBeUndefined();
  });
});

describe('layout helpers', () => {
  it('clamps into the grid', () => {
    expect(clampLayout({ x: 30, y: -2, w: 40, h: 1 })).toEqual({ x: 0, y: 0, w: 24, h: 2 });
    expect(clampLayout({ x: 20, y: 1, w: 8, h: 50 })).toEqual({ x: 16, y: 1, w: 8, h: 40 });
  });
  it('maps layouts back to widths', () => {
    expect([24, 18, 12, 9, 8, 6].map(widthOf)).toEqual([2, 2, 1, 1, 3, 3]);
  });
  it('floats panels up into gaps', () => {
    const out = compact([item('a', 0, 5, 12, 4), item('b', 12, 9, 12, 4), item('c', 0, 20, 24, 2)]);
    expect(out.map((x) => x.layout.y)).toEqual([0, 0, 4]);
    expect(noOverlap(out)).toBe(true);
  });
  it('moves a panel and pushes the ones in its way', () => {
    const items = [item('a', 0, 0, 12, 4), item('b', 12, 0, 12, 4), item('c', 0, 4, 24, 4)];
    const out = moveItem(items, 'c', 0, 0);
    expect(out.find((x) => x.id === 'c').layout).toEqual({ x: 0, y: 0, w: 24, h: 4 });
    expect(out.find((x) => x.id === 'a').layout.y).toBe(4);
    expect(noOverlap(out)).toBe(true);
  });
  it('resizes within the grid and keeps panels apart', () => {
    const items = [item('a', 0, 0, 12, 4), item('b', 12, 0, 12, 4)];
    const out = resizeItem(items, 'a', 30, 6);
    expect(out[0].layout).toEqual({ x: 0, y: 0, w: 24, h: 6 });
    expect(out[1].layout.y).toBe(6);
    expect(noOverlap(out)).toBe(true);
  });
  it('finds a free spot, or the bottom', () => {
    expect(freeSpot([item('a', 0, 0, 12, 4)], 12, 4)).toEqual({ x: 12, y: 0, w: 12, h: 4 });
    expect(freeSpot([item('a', 0, 0, 24, 4)], 6, 4)).toEqual({ x: 0, y: 4, w: 6, h: 4 });
    expect(bottomOf([item('a', 0, 3, 24, 4)])).toBe(7);
  });
  it('converts between grid units and pixels', () => {
    expect(toPx({ x: 12, y: 1, w: 12, h: 2 }, 1190)).toEqual({ left: 600, top: 40, width: 590, height: 70 });
    expect(fromPx(100, 41, 1190)).toEqual({ dx: 2, dy: 1 });
  });
  it('splits a board into sections', () => {
    const s = sectionsOf({ rows: [{ id: 'r1', title: 'R' }], panels: [{ id: 'a', row: 'r1', layout: { x: 0, y: 1 } }, { id: 'b', row: 'zz', layout: { x: 0, y: 0 } }] });
    expect(s.map((x) => x.panels.map((p) => p.id))).toEqual([['b'], ['a']]);
  });
});
