import { useLayoutEffect, useRef, useState } from 'react';
import { applyPick, enterPicks, growTo, logsContext, promContext, rank, textContext } from '../lib/autocomplete.js';

const CONTEXT = { prom: promContext, text: textContext };
const contextOf = (lang) => CONTEXT[lang] || logsContext;

const KIND_LABEL = { field: 'field', value: 'value', metric: 'metric or function', label: 'label', labelValue: 'value', term: 'seen in your events' };

/**
 * One-line query box that grows with the text and suggests as you type:
 * log fields and their values (LogsQL), metrics, functions, labels and
 * label values (PromQL). Arrows move, Tab or Enter pick, Esc closes,
 * Ctrl+Space asks; with the list closed, Enter runs and Shift+Enter breaks
 * the line. In a free-text search (lang text) Enter runs unless an arrow
 * moved through the list. suggest(ctx) answers the candidates for a context.
 */
export default function QueryInput({ value, onChange, onRun, placeholder, label = 'Query', lang = 'logs', suggest, mono = true }) {
  const ref = useRef(null);
  const seq = useRef(0);
  const [items, setItems] = useState([]);
  const [sel, setSel] = useState(0);
  const [moved, setMoved] = useState(false); // an arrow moved through the list
  const [ctx, setCtx] = useState(null);
  const [open, setOpen] = useState(false);
  const listId = `ac-${label.replace(/\W+/g, '-')}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${growTo(el.scrollHeight + 2)}px`;
  }, [value]);

  const refresh = async (text, pos, force = false) => {
    if (!suggest) return;
    const c = contextOf(lang)(text, pos);
    setCtx({ ...c, pos });
    const typing = c.prefix || c.kind === 'value' || c.kind === 'labelValue' || c.kind === 'label';
    if (!force && !typing) { setOpen(false); return; }
    const n = ++seq.current;
    const list = await Promise.resolve(suggest(c)).catch(() => []);
    if (n !== seq.current) return;
    const ranked = rank(list || [], c.prefix, 12);
    setItems(ranked);
    setSel(0);
    setMoved(false);
    setOpen(ranked.length > 0);
  };

  const pick = (item) => {
    const el = ref.current;
    const pos = el ? el.selectionStart : value.length;
    const c = contextOf(lang)(value, pos);
    const r = applyPick(value, pos, c, item, lang);
    onChange(r.text);
    setOpen(false);
    requestAnimationFrame(() => {
      if (!ref.current) return;
      ref.current.focus();
      ref.current.setSelectionRange(r.pos, r.pos);
      refresh(r.text, r.pos); // a field picked: its values come next
    });
  };

  const onKeyDown = (e) => {
    if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); refresh(value, e.currentTarget.selectionStart, true); return; }
    if (open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMoved(true); setSel((s) => (s + 1) % items.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMoved(true); setSel((s) => (s - 1 + items.length) % items.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && enterPicks(lang, moved))) { e.preventDefault(); pick(items[sel]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); setOpen(false); onRun(value.trim()); }
  };

  return (
    <div className="ac-wrap">
      <textarea ref={ref} className={`input ac-input ${mono ? 'mono' : ''}`} rows={1} value={value} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off"
        aria-label={label} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open ? `${listId}-${sel}` : undefined}
        onChange={(e) => { onChange(e.target.value); refresh(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onClick={(e) => refresh(value, e.currentTarget.selectionStart, lang === 'text' && !value)} />
      {open && (
        <ul className="ac-list" id={listId} role="listbox">
          <li className="ac-head" aria-hidden="true">{KIND_LABEL[ctx?.kind] || 'suggestions'}{ctx?.field || ctx?.label ? <b className="mono"> {ctx.field || ctx.label}</b> : null}<span className="grow" /><kbd>tab</kbd></li>
          {items.map((it, i) => (
            <li key={it} id={`${listId}-${i}`} role="option" aria-selected={i === sel} className={`mono ${i === sel ? 'on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(it); }} onMouseEnter={() => setSel(i)}>{it}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
