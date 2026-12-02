// Layout of native dashboards: a 24-column grid where each panel has
// layout {x, y, w, h} (h in rows of ROW_H pixels), relative to its section
// (the dashboard row it belongs to). Panels float up to fill gaps, like
// Grafana and Datadog. Pure, tested in grid.test.js.

export const COLS = 24;
export const ROW_H = 30;
export const GAP = 10;
export const MIN_W = 2;
export const MIN_H = 2;
export const MAX_H = 40;

const LEGACY_W = { 1: 12, 2: 24, 3: 8 };

/** Default height (rows) of a panel by visualization. */
export function defaultHeight(viz) {
  if (viz === 'number') return 4;
  if (viz === 'gauge') return 6;
  if (viz === 'text') return 5;
  return 8;
}

/** Old width (1 half, 2 full, 3 third) from a layout, for clients that only read width. */
export function widthOf(w) {
  if (w >= 18) return 2;
  if (w <= 8) return 3;
  return 1;
}

/** Clamps a layout into the grid. */
export function clampLayout(l = {}) {
  const w = Math.min(COLS, Math.max(1, Math.round(Number(l.w) || 12)));
  const x = Math.min(COLS - w, Math.max(0, Math.round(Number(l.x) || 0)));
  const h = Math.min(MAX_H, Math.max(MIN_H, Math.round(Number(l.h) || 8)));
  const y = Math.max(0, Math.round(Number(l.y) || 0));
  return { x, y, w, h };
}

/**
 * Layouts for panels saved before the grid (width only), section by
 * section, in their order: rows of panels left to right, each line as tall
 * as its tallest panel (what the old CSS grid did). Panels that already have
 * a layout keep it; the legacy ones go below them. Mirrors packLegacy in
 * apps/services/internal/api.
 */
export function packLegacy(panels = []) {
  const bottom = {};
  for (const p of panels) {
    if (!p.layout) continue;
    const s = p.row || '';
    bottom[s] = Math.max(bottom[s] || 0, (p.layout.y || 0) + (p.layout.h || 0));
  }
  const cursor = {};
  const lines = {};
  const out = panels.map((p) => ({ ...p }));
  out.forEach((p, i) => {
    if (p.layout) {
      p.layout = clampLayout(p.layout);
      return;
    }
    const s = p.row || '';
    const c = cursor[s] || (cursor[s] = { x: 0, y: bottom[s] || 0, lineH: 0, line: [] });
    const w = LEGACY_W[p.width] || 12;
    const h = defaultHeight(p.viz);
    if (c.x + w > COLS) {
      c.y += c.lineH;
      c.x = 0;
      c.lineH = 0;
      c.line = [];
    }
    p.layout = { x: c.x, y: c.y, w, h };
    c.x += w;
    c.lineH = Math.max(c.lineH, h);
    c.line.push(i);
    for (const j of c.line) out[j].layout.h = c.lineH;
    lines[s] = c;
  });
  return out;
}

/** Whether two layouts overlap. */
export function collides(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

const byPos = (a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x;

/**
 * Floats every item up as far as it goes without overlapping the ones above
 * (items: [{ id, layout }]); `pinned` (an id) keeps its place, the others
 * move around it. Returns new items in the same order.
 */
export function compact(items = [], pinned = null) {
  const placed = [];
  const result = new Map();
  const pin = items.find((it) => it.id === pinned);
  if (pin) {
    const l = clampLayout(pin.layout);
    placed.push(l);
    result.set(pin.id, l);
  }
  for (const it of [...items].filter((x) => x.id !== pinned).sort(byPos)) {
    const l = { ...clampLayout(it.layout) };
    l.y = 0;
    // Move down until free; start from 0 so it floats up into gaps.
    for (;;) {
      const hit = placed.find((p) => collides(p, l));
      if (!hit) break;
      l.y = hit.y + hit.h;
    }
    placed.push(l);
    result.set(it.id, l);
  }
  return items.map((it) => ({ ...it, layout: result.get(it.id) }));
}

/** Moves one item to (x, y) and re-flows the others around it. */
export function moveItem(items, id, x, y) {
  const moved = items.map((it) => (it.id === id ? { ...it, layout: clampLayout({ ...it.layout, x, y }) } : it));
  return compact(pushDown(moved, id), id);
}

/** Resizes one item to (w, h) and re-flows the others around it. */
export function resizeItem(items, id, w, h) {
  const moved = items.map((it) => {
    if (it.id !== id) return it;
    const ww = Math.min(COLS - it.layout.x, Math.max(MIN_W, w));
    return { ...it, layout: clampLayout({ ...it.layout, w: ww, h: Math.max(MIN_H, h) }) };
  });
  return compact(pushDown(moved, id), id);
}

/** Pushes the items under a moved one so it can take its place. */
function pushDown(items, id) {
  const it = items.find((x) => x.id === id);
  if (!it) return items;
  const a = it.layout;
  return items.map((x) => {
    if (x.id === id || !collides(a, x.layout)) return x;
    return { ...x, layout: { ...x.layout, y: a.y + a.h } };
  });
}

/** Rows used by a set of layouts. */
export function bottomOf(items = []) {
  return items.reduce((m, it) => Math.max(m, (it.layout?.y || 0) + (it.layout?.h || 0)), 0);
}

/**
 * Where a new w x h panel goes: the first free spot scanning top to bottom,
 * left to right, or below everything.
 */
export function freeSpot(items = [], w = 12, h = 8) {
  const ls = items.map((it) => it.layout);
  const end = bottomOf(items);
  for (let y = 0; y <= end; y += 1) {
    for (let x = 0; x + w <= COLS; x += 1) {
      const c = { x, y, w, h };
      if (!ls.some((l) => collides(l, c))) return c;
    }
  }
  return { x: 0, y: end, w, h };
}

/** Pixel box of a layout in a container of the given width. */
export function toPx(l, width, rowH = ROW_H, gap = GAP) {
  const colW = (width - gap * (COLS - 1)) / COLS;
  return {
    left: l.x * (colW + gap),
    top: l.y * (rowH + gap),
    width: l.w * colW + (l.w - 1) * gap,
    height: l.h * rowH + (l.h - 1) * gap,
  };
}

/** Grid units from a pixel offset (drag deltas). */
export function fromPx(dx, dy, width, rowH = ROW_H, gap = GAP) {
  const colW = (width - gap * (COLS - 1)) / COLS;
  return { dx: Math.round(dx / (colW + gap)), dy: Math.round(dy / (rowH + gap)) };
}

/** Height in pixels of a section. */
export function heightPx(items, rowH = ROW_H, gap = GAP) {
  const b = bottomOf(items);
  return b ? b * (rowH + gap) - gap : 0;
}

/**
 * The sections of a dashboard: the top one (no header) then one per row,
 * each with its panels in reading order. Panels pointing at a missing row
 * fall in the top section.
 */
export function sectionsOf(board = {}) {
  const rows = board.rows || [];
  const ids = new Set(rows.map((r) => r.id));
  const sec = [{ row: null, panels: [] }, ...rows.map((r) => ({ row: r, panels: [] }))];
  const at = new Map(sec.map((s, i) => [s.row?.id ?? '', i]));
  for (const p of board.panels || []) {
    const key = p.row && ids.has(p.row) ? p.row : '';
    sec[at.get(key)].panels.push(p);
  }
  for (const s of sec) s.panels.sort((a, b) => (a.layout?.y ?? 0) - (b.layout?.y ?? 0) || (a.layout?.x ?? 0) - (b.layout?.x ?? 0));
  return sec;
}

/** Order of panels for phones: sections in order, panels in reading order. */
export function readingOrder(board = {}) {
  return sectionsOf(board).flatMap((s) => s.panels);
}
