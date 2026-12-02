import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Clipboard, Copy, LayoutDashboard, Maximize, MoreVertical, Pencil, Plus, RefreshCw, Rows, Templates, TextAa, Trash2 } from '../icons.jsx';
import { REFRESH } from '../../lib/panels.js';
import Popover from '../Popover.jsx';
import { ModuleLink } from '../ui.jsx';
import { VIZ_CATALOG } from './VizOptions.jsx';

const Key = ({ k }) => <kbd className="kbd">{k}</kbd>;

/** The menu of a panel: view, edit, duplicate, copy, move to a row, remove. */
export function PanelMenu({ panel, canEdit, editing, rows = [], onView, onEdit, onDuplicate, onCopy, onMove, onRemove }) {
  return (
    <Popover width={220} label={`Panel ${panel.title}`} trigger={(p) => <button {...p} className="dp-menu-btn" title="Panel menu" aria-label="Panel menu"><MoreVertical /></button>}>
      <button type="button" onClick={onView}><span className="mi"><Maximize />View</span><Key k="v" /></button>
      {canEdit && <button type="button" onClick={onEdit}><span className="mi"><Pencil />Edit</span><Key k="e" /></button>}
      {canEdit && <button type="button" onClick={onDuplicate}><span className="mi"><Copy />Duplicate</span></button>}
      <button type="button" onClick={onCopy}><span className="mi"><Clipboard />Copy panel JSON</span></button>
      {canEdit && editing && rows.length > 0 && <>
        <div className="sep" />
        <div className="menu-label">Move to</div>
        <button type="button" disabled={!panel.row} onClick={() => onMove('')}><span className="mi"><Rows />Top of the dashboard</span></button>
        {rows.filter((r) => r.id !== panel.row).map((r) => <button key={r.id} type="button" onClick={() => onMove(r.id)}><span className="mi"><Rows /><span className="ellipsis">{r.title}</span></span></button>)}
      </>}
      {canEdit && <>
        <div className="sep" />
        <button type="button" className="danger" onClick={onRemove}><span className="mi"><Trash2 />Remove</span></button>
      </>}
    </Popover>
  );
}

/** Header of a collapsible row (section) of panels. */
export function RowHeader({ row, count, collapsed, onToggle, editing, onRename, onUp, onDown, onRemove, onAdd }) {
  const [title, setTitle] = useState(row.title);
  return (
    <div className={`dr${collapsed ? ' collapsed' : ''}`}>
      <button type="button" className="dr-toggle" onClick={onToggle} aria-expanded={!collapsed} title={collapsed ? 'Expand' : 'Collapse'}>
        {collapsed ? <ChevronRight /> : <ChevronDown />}
        {!editing && <span className="dr-title">{row.title}</span>}
      </button>
      {editing && (
        <input className="input dr-input" value={title} maxLength={120} aria-label="Row title"
          onChange={(e) => setTitle(e.target.value)} onBlur={() => onRename(title.trim() || 'Row')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      )}
      {collapsed && <span className="dr-count subtle small">{count} {count === 1 ? 'panel' : 'panels'}</span>}
      <span className="dr-line" />
      {editing && (
        <span className="dr-actions">
          <button type="button" className="btn icon sm ghost" title="Add a panel to this row" onClick={onAdd}><Plus /></button>
          <button type="button" className="btn icon sm ghost" title="Move row up" disabled={!onUp} onClick={onUp}><ArrowUp /></button>
          <button type="button" className="btn icon sm ghost" title="Move row down" disabled={!onDown} onClick={onDown}><ArrowDown /></button>
          <button type="button" className="btn icon sm ghost" title="Remove row (its panels move up)" onClick={onRemove}><Trash2 /></button>
        </span>
      )}
    </div>
  );
}

/** Add menu of edit mode: panel, text, row, paste. */
export function AddMenu({ onPanel, onText, onRow, onPaste, canPaste, full }) {
  return (
    <Popover width={230} label="Add" trigger={(p) => <button {...p} className="btn" disabled={full}><Plus />Add<ChevronDown className="chev" /></button>}>
      <button type="button" onClick={onPanel}><span className="mi"><LayoutDashboard />Panel</span><Key k="a" /></button>
      <button type="button" onClick={onText}><span className="mi"><TextAa />Text</span></button>
      <button type="button" onClick={onRow}><span className="mi"><Rows />Row</span></button>
      <div className="sep" />
      <button type="button" disabled={!canPaste} onClick={onPaste}><span className="mi"><Clipboard />Paste panel</span></button>
    </Popover>
  );
}

/** Auto refresh picker with the refresh-now button. */
export function RefreshPicker({ value, onChange, onRefresh, busy }) {
  const label = REFRESH.find(([k]) => k === value)?.[1] || 'Off';
  return (
    <div className="btn-split">
      <button type="button" className="btn icon" title="Refresh now" onClick={onRefresh}><RefreshCw className={busy ? 'spin' : ''} /></button>
      <Popover width={160} label="Auto refresh" trigger={(p) => <button {...p} className="btn split-r" title="Auto refresh">{value === 'off' ? '' : label}<ChevronDown className="chev" /></button>}>
        <div className="menu-label">Auto refresh</div>
        {REFRESH.map(([k, l]) => <button key={k} type="button" className={k === value ? 'on' : ''} onClick={() => onChange(k)}><span>{l}</span>{k === value && <Check size={14} />}</button>)}
      </Popover>
    </div>
  );
}

const QUICK_ICON = Object.fromEntries(VIZ_CATALOG.map(([v, , Icon]) => [v, Icon]));

/** The empty dashboard: start with a panel, or one of the suggested ones. */
export function EmptyBoard({ canEdit, suggestions = [], onAdd, onPick, onText, onRow, templatesLink }) {
  return (
    <div className="de">
      <div className="de-head">
        <LayoutDashboard />
        <h2>Start with a panel</h2>
      </div>
      {canEdit && (
        <div className="de-actions">
          <button type="button" className="btn primary" onClick={onAdd}><Plus />Add panel</button>
          <button type="button" className="btn" onClick={onText}><TextAa />Text</button>
          <button type="button" className="btn" onClick={onRow}><Rows />Row</button>
          {templatesLink && <ModuleLink className="btn ghost" to={templatesLink}><Templates />Templates</ModuleLink>}
        </div>
      )}
      {canEdit && suggestions.length > 0 && (
        <>
          <div className="de-label">Suggested from your data</div>
          <div className="de-grid">
            {suggestions.map((s) => {
              const Icon = QUICK_ICON[s.viz] || LayoutDashboard;
              return (
                <button key={s.key} type="button" className="de-card" onClick={() => onPick(s)}>
                  <Icon />
                  <span className="de-card-title">{s.title}</span>
                  <span className="de-card-src">{s.source}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
