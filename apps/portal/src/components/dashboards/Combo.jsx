import { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * A text input with a filtered list of suggestions (metric names, labels,
 * fields, values). Free text is allowed; Enter or a click picks the
 * highlighted suggestion; the list shows at most 60 matches.
 */
export default function Combo({ value, onChange, options = [], placeholder, className = '', mono = false, autoFocus = false, onCommit, width, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value || '');
  const [hi, setHi] = useState(0);
  const id = useId();
  const box = useRef(null);
  useEffect(() => setText(value || ''), [value]);
  const matches = useMemo(() => {
    const t = text.trim().toLowerCase();
    const list = t && t !== String(value || '').toLowerCase() ? options.filter((o) => o.toLowerCase().includes(t)) : options;
    // Prefix matches first.
    return (t ? [...list].sort((a, b) => (b.toLowerCase().startsWith(t) ? 1 : 0) - (a.toLowerCase().startsWith(t) ? 1 : 0)) : list).slice(0, 60);
  }, [options, text, value]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!box.current?.contains(e.target)) { setOpen(false); commit(text); } };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (v) => {
    if (v !== value) onChange(v);
    onCommit?.(v);
  };
  const pick = (v) => {
    setText(v);
    setOpen(false);
    commit(v);
  };
  return (
    <div className={`combo ${className}`} ref={box} style={width ? { width } : undefined}>
      <input className={`input${mono ? ' mono' : ''}`} value={text} placeholder={placeholder} autoFocus={autoFocus} aria-label={ariaLabel || placeholder}
        role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list" spellCheck={false}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setOpen(true); setHi(0); }}
        onBlur={() => { if (!open) commit(text); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, matches.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); pick(open && matches[hi] !== undefined ? matches[hi] : text); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
          else if (e.key === 'Tab') { setOpen(false); commit(text); }
        }} />
      {open && matches.length > 0 && (
        <ul className="combo-list" id={id} role="listbox">
          {matches.map((o, i) => (
            <li key={o} role="option" aria-selected={i === hi} className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setHi(i)}>
              {o}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
