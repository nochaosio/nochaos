import { useEffect, useRef, useState } from 'react';
import { compact, fromPx, GAP, heightPx, moveItem, resizeItem, ROW_H, toPx } from '../../lib/grid.js';

/** Below this container width panels stack in reading order (phones). */
const STACK_BELOW = 720;

/**
 * Width of the grid. A hidden or collapsed moment (width 0) keeps the last
 * width: panels stay mounted and never query again for a layout blink.
 */
function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const next = Math.floor(e.contentRect.width);
      if (next > 0) setW(next);
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Height of a stacked panel on a phone: its own rows, at least a readable chart. */
function phoneHeight(p) {
  const h = Math.min(12, Math.max(p.layout.h, p.viz === 'number' ? 4 : 7));
  return h * ROW_H + (h - 1) * GAP;
}

/**
 * The 24-column grid of one dashboard section. In edit mode a panel moves
 * by dragging its header and resizes from its bottom-right corner; the
 * others make room and float up. On narrow screens panels stack in reading
 * order. Both modes render the same elements, so switching never remounts
 * (and never re-queries) a panel.
 * renderPanel(panel, { headProps, resizeHandle, dragging }) draws a panel.
 */
export default function Grid({ panels, editing, onLayout, renderPanel }) {
  const ref = useRef(null);
  const width = useWidth(ref);
  const stacked = width > 0 && width < STACK_BELOW;
  const [drag, setDrag] = useState(null); // { id, mode, x0, y0, orig, items, dx, dy }
  const dragRef = useRef(null);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return undefined;
    const move = (e) => {
      const d = dragRef.current;
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;
      const g = fromPx(dx, dy, width);
      const items = d.mode === 'move'
        ? moveItem(panels, d.id, d.orig.x + g.dx, Math.max(0, d.orig.y + g.dy))
        : resizeItem(panels, d.id, d.orig.w + g.dx, d.orig.h + g.dy);
      setDrag({ ...d, dx, dy, items });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (d?.items) onLayout(compact(d.items));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [drag?.id, drag?.mode, panels, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = (p, mode) => (e) => {
    if (!editing || stacked || e.button !== 0) return;
    if (mode === 'move' && e.target.closest('button, a, input, select, textarea, .menu-wrap')) return;
    e.preventDefault();
    setDrag({ id: p.id, mode, x0: e.clientX, y0: e.clientY, orig: p.layout, items: null, dx: 0, dy: 0 });
  };

  const items = drag?.items || panels;
  const at = new Map(items.map((p) => [p.id, p.layout]));
  const height = stacked ? undefined : Math.max(heightPx(items) + (drag ? 4 * (ROW_H + GAP) : 0), editing ? ROW_H * 2 : 0);
  // Stacked: reading order. Grid: absolute boxes (order does not matter).
  const order = stacked ? [...panels].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x) : panels;
  const ghost = !stacked && width > 0 && drag?.items ? toPx(at.get(drag.id), width) : null;
  return (
    <div className={`dg${stacked ? ' stacked' : ''}${editing ? ' editing' : ''}${drag ? ' dragging' : ''}`} ref={ref} style={{ height }}>
      {ghost && <div className="dg-ghost" style={{ transform: `translate(${ghost.left}px, ${ghost.top}px)`, width: ghost.width, height: ghost.height }} />}
      {order.map((p) => {
        const active = drag?.id === p.id;
        let style;
        if (stacked) style = { height: phoneHeight(p) };
        else if (width === 0) style = { visibility: 'hidden' };
        else {
          let box = toPx(at.get(p.id) || p.layout, width);
          if (active && drag.mode === 'move') {
            const o = toPx(p.layout, width);
            box = { ...o, left: o.left + drag.dx, top: o.top + drag.dy };
          } else if (active && drag.mode === 'resize') {
            const o = toPx(p.layout, width);
            box = { ...o, width: Math.max(60, o.width + drag.dx), height: Math.max(60, o.height + drag.dy) };
          }
          style = { transform: `translate(${box.left}px, ${box.top}px)`, width: box.width, height: box.height };
        }
        return (
          <div key={p.id} className={`dg-cell${active ? ' active' : ''}`} style={style}>
            {renderPanel(p, {
              headProps: editing && !stacked ? { onPointerDown: start(p, 'move'), className: 'dp-head handle' } : {},
              resizeHandle: editing && !stacked ? <span className="dg-resize" onPointerDown={start(p, 'resize')} aria-label="Resize" title="Drag to resize" /> : null,
              dragging: active,
            })}
          </div>
        );
      })}
    </div>
  );
}
