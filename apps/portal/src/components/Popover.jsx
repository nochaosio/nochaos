import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { menuPosition } from '../lib/popover.js';

/**
 * Button + floating panel. Closes on outside click, Escape (focus returns to
 * the trigger) and, unless `keepOpen`, on any click inside the panel.
 * `trigger(props)` renders the button and must spread the props on it.
 *
 * The panel is rendered in a portal on <body> with fixed coordinates taken
 * from the trigger: inside the page it was clipped by any ancestor with
 * overflow hidden (the Overview header hid the environment list).
 */
export default function Popover({ trigger, children, align = 'end', width, keepOpen = false, label, className = '' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const btn = useRef(null);
  const panel = useRef(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);

  const place = useCallback(() => {
    if (!btn.current) return;
    setPos(menuPosition(btn.current.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, align, width || 210));
  }, [align, width]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    // Capture: a scroll inside any container moves the trigger too.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || panel.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`menu-wrap ${className}`} ref={ref}>
      {trigger({
        ref: btn,
        type: 'button',
        'aria-haspopup': 'true',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: () => setOpen((o) => !o),
      })}
      {open && pos && createPortal(
        <div id={id} ref={panel} className="menu floating" role="menu" aria-label={label}
          style={{ minWidth: width && Math.min(width, pos.maxWidth), top: pos.top, left: pos.left, right: pos.right, maxHeight: pos.maxHeight, maxWidth: pos.maxWidth }}
          onClick={keepOpen ? undefined : (e) => e.target.closest('button, a') && close()}>
          {typeof children === 'function' ? children(close) : children}
        </div>,
        document.body,
      )}
    </div>
  );
}
