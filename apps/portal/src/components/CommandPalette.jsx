import { limitOf } from '../lib/edition.js';
import { extCommands } from '../lib/extensions.js';
import { Boxes, CornerDownLeft, Search } from './icons.jsx';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { flattenNav } from '../lib/nav.js';
import { pathOn, moduleOn } from '../lib/features.js';
import { rank } from '../lib/search.js';
import { pathAllowed } from '../lib/roles.js';

const KEYWORDS = {
  '/api-keys': 'tokens ingest otlp',
  '/ai': 'mcp claude cursor llm assistant agent',
  '/setup': 'onboarding instrument opentelemetry sdk',
  '/privacy': 'lgpd pii masking',
  '/data-export': 's3 bucket archive backup copy r2 minio data lake',
  '/audit-log': 'audit history who changed security compliance events',
  '/logs': 'victorialogs logsql search',
  '/metrics': 'promql prometheus explore',
  '/slos': 'error budget burn rate objectives',
  '/schema': 'semantic conventions attributes drift',
  '/service-map': 'topology dependencies graph',
  ...extCommands,
};

/**
 * Global search and navigation (Ctrl/Cmd+K): pages, services and actions in
 * one list, fully keyboard driven. Follows the ARIA combobox pattern.
 */
export default function CommandPalette({ me, icons, actions, recent, onNavigate, onClose }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [services, setServices] = useState([]);
  const input = useRef(null);
  const list = useRef(null);
  const listId = useId();
  const apm = moduleOn(me, 'apm');

  useEffect(() => {
    input.current?.focus();
    if (!apm) return undefined;
    let live = true;
    api.redServices('1h', '')
      .then((d) => live && setServices([...new Set((d?.services || []).map((s) => s.service))]))
      .catch(() => {}); // search still works for pages and actions
    return () => {
      live = false;
    };
  }, [apm]);

  const pages = useMemo(
    () => flattenNav((p) => pathOn(me, p) && pathAllowed(me, p) && (p !== '/members' || !limitOf(me, 'max_members') || limitOf(me, 'max_members') > 1))
      .map((p) => ({ kind: 'page', id: `page:${p.path}`, label: p.label, hint: p.section, path: p.path, icon: icons[p.icon], keywords: KEYWORDS[p.path] })),
    [me, icons],
  );

  const groups = useMemo(() => {
    const svc = services.map((name) => ({ kind: 'service', id: `svc:${name}`, label: name, hint: 'Service', path: `/services/${encodeURIComponent(name)}`, icon: Boxes }));
    if (!q.trim()) {
      const byPath = new Map(pages.map((p) => [p.path, p]));
      const rec = recent.map((p) => byPath.get(p)).filter(Boolean).slice(0, 5);
      return [
        ['Recent', rec],
        ['Pages', pages.filter((p) => !rec.includes(p)).slice(0, 8)],
        // The theme switches are many: they show when searched ("theme", a name).
        ['Actions', actions.filter((a) => !a.id.startsWith('theme:'))],
      ].filter(([, items]) => items.length);
    }
    return [
      ['Pages', rank(pages, q, 8)],
      ['Services', rank(svc, q, 6)],
      ['Actions', rank(actions, q, 8)],
    ].filter(([, items]) => items.length);
  }, [q, pages, services, actions, recent]);

  const flat = groups.flatMap(([, items]) => items);
  const current = flat[Math.min(active, flat.length - 1)];

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (item) => {
    if (!item) return;
    onClose();
    if (item.run) item.run();
    else onNavigate(item.path);
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (flat.length ? (a + 1) % flat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (flat.length ? (a - 1 + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(current);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let n = -1;
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-input">
          <Search />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
            placeholder="Search pages, services and actions…" role="combobox" aria-expanded="true"
            aria-controls={listId} aria-activedescendant={current ? `${listId}-${current.id}` : undefined} aria-autocomplete="list" spellCheck={false} />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" id={listId} role="listbox" ref={list}>
          {groups.map(([title, items]) => (
            <div key={title} role="group" aria-label={title}>
              <div className="palette-group">{title}</div>
              {items.map((item) => {
                n += 1;
                const idx = n;
                const Icon = item.icon;
                const on = current?.id === item.id;
                return (
                  <div key={item.id} id={`${listId}-${item.id}`} role="option" aria-selected={on} className={`palette-item ${on ? 'on' : ''}`}
                    onMouseMove={() => active !== idx && setActive(idx)} onClick={() => run(item)}>
                    {Icon && <Icon />}
                    <span className="grow ellipsis">{item.label}</span>
                    <span className="subtle small">{item.hint}</span>
                    {on && <CornerDownLeft className="enter" />}
                  </div>
                );
              })}
            </div>
          ))}
          {flat.length === 0 && <div className="palette-empty">No results for “{q}”</div>}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>[</kbd> toggle sidebar</span>
          <span><kbd>/</kbd> or <kbd>Ctrl</kbd><kbd>K</kbd> search</span>
        </div>
      </div>
    </div>
  );
}
