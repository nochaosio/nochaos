import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { exportFileName, varsFromParams } from '../../lib/gaps.js';
import { useFilters, useLinkWithFilters, useMe } from '../../lib/context.jsx';
import { useAsync } from '../../lib/hooks.js';
import { can, readOnlyReason } from '../../lib/roles.js';
import { moduleOn } from '../../lib/features.js';
import { sectionsOf } from '../../lib/grid.js';
import {
  boardBody, boardKey, duplicatePanel, MAX_PANELS, MAX_ROWS, movePanelToRow, newId, newPanel, normalizeBoard,
  panelFromJSON, placePanel, quickStarts, refreshMs, removeRow,
} from '../../lib/panels.js';
import { Copy, Download, MoreVertical, Pencil, Save, Settings, Star, Tv, X, ZoomOut } from '../icons.jsx';
import { EnvPicker, TimePicker } from '../pickers.jsx';
import Popover from '../Popover.jsx';
import { Page } from '../Shell.jsx';
import { ErrorText, Loading, PageHeader, Tip, useModuleOn } from '../ui.jsx';
import { VariablesBar } from '../DashboardVars.jsx';
import { AddMenu, EmptyBoard, PanelMenu, RefreshPicker, RowHeader } from './BoardParts.jsx';
import Grid from './Grid.jsx';
import { PanelCard } from './Panel.jsx';
import PanelEditor from './PanelEditor.jsx';
import SettingsDrawer from './SettingsDrawer.jsx';
import { isStarred, toggleStar } from './stars.js';
import ViewAsCode from '../ViewAsCode.jsx';

const CLIP = 'oop.dashboards.panel';
const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
const clock = (t) => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function readClip() {
  try { return localStorage.getItem(CLIP) || ''; } catch { return ''; }
}

/** A native dashboard: sections of panels on the grid, view and edit modes. */
export default function DashboardView() {
  const { id } = useParams();
  const { me } = useMe();
  const { range, env, setRange } = useFilters();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const [params, setParams] = useSearchParams();
  const ro = !can(me, 'member');
  const templatesOn = useModuleOn('templates');
  const res = useAsync(() => api.dashboard(id), [id]);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [editor, setEditor] = useState(null); // { panel, row, isNew }
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState({});
  const [tick, setTick] = useState(0);
  const [refresh, setRefresh] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [starred, setStarred] = useState(false);
  const [clip, setClip] = useState(readClip);
  const hover = useRef(null);

  useEffect(() => {
    if (!res.data) return;
    setSaved(normalizeBoard(res.data));
    setStarred(isStarred(res.data));
  }, [res.data]);

  const board = draft || saved;
  const editing = draft !== null;
  const dirty = editing && boardKey(draft) !== boardKey(saved);
  const settings = board?.settings || {};
  const tv = templatesOn && params.get('tv') === '1';
  const full = params.get('view');
  const zoom = useMemo(() => {
    const f = Number(params.get('from'));
    const t = Number(params.get('to'));
    return f > 0 && t > f ? { from: f, to: t } : null;
  }, [params]);
  const varValues = varsFromParams(params);
  const vars = templatesOn && board?.variables?.length ? { variables: board.variables, values: varValues } : null;

  const setParam = useCallback((patch, replace = true) => {
    setParams((cur) => {
      const next = new URLSearchParams(cur);
      for (const [k, v] of Object.entries(patch)) if (v === null || v === undefined || v === '') next.delete(k); else next.set(k, String(v));
      return next;
    }, { replace });
  }, [setParams]);
  const setZoom = useCallback((z) => setParam({ from: z?.from, to: z?.to }, false), [setParam]);
  const onZoom = useCallback((from, to) => setZoom({ from, to }), [setZoom]);
  const onZoomOut = useCallback(() => setZoom(null), [setZoom]);

  // The dashboard's default range, when the link did not choose one.
  const opened = useRef(false);
  useEffect(() => {
    if (!saved || opened.current) return;
    opened.current = true;
    if (saved.settings?.time_range && !params.get('range')) setRange(saved.settings.time_range);
    if (params.get('edit') === '1') {
      setParam({ edit: null });
      if (!ro) setDraft(structuredClone(saved));
    }
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new range ends the zoom.
  const lastRange = useRef(range);
  useEffect(() => {
    if (lastRange.current !== range && zoom) setZoom(null);
    lastRange.current = range;
  }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto refresh: the picker, else the dashboard setting, else every minute.
  const every = tv ? 30000 : refreshMs(refresh ?? settings.refresh ?? '1m');
  useEffect(() => {
    if (!every || editing || zoom) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), every);
    return () => clearInterval(t);
  }, [every, editing, zoom]);

  // Unsaved changes: the browser asks before leaving, and so do links.
  useEffect(() => {
    if (!dirty) return undefined;
    const before = (e) => { e.preventDefault(); e.returnValue = ''; };
    const click = (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a || a.target === '_blank' || e.defaultPrevented) return;
      if (!window.confirm('Leave this dashboard? Your unsaved changes will be lost.')) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', before);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', before);
      document.removeEventListener('click', click, true);
    };
  }, [dirty]);

  const mutate = useCallback((fn) => setDraft((d) => fn(d ?? structuredClone(saved))), [saved]);
  const ctx = useMemo(() => ({
    range, env, tick, vars, zoom, onZoom, onZoomOut,
    syncKey: settings.crosshair && settings.crosshair !== 'off' ? `dash-${id}` : undefined,
    syncMode: settings.crosshair || 'off',
  }), [range, env, tick, JSON.stringify(vars), zoom, onZoom, onZoomOut, settings.crosshair, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async () => {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    try {
      const out = await api.updateDashboard(id, boardBody(draft));
      setSaved(normalizeBoard(out));
      setDraft(null);
    } catch (x) { setErr(x); }
    setBusy(false);
  }, [draft, id]);
  const discard = () => {
    if (dirty && !window.confirm('Discard your changes?')) return;
    setDraft(null);
    setErr(null);
  };
  const openEditor = (panel, row = '', isNew = false) => {
    if (ro) return;
    if (!editing) setDraft(structuredClone(saved));
    setEditor({ panel, row, isNew });
  };
  const applyPanel = (p) => {
    const { isNew, row } = editor;
    mutate((d) => (isNew ? placePanel(d, p, row) : { ...d, panels: d.panels.map((x) => (x.id === p.id ? { ...p, layout: x.layout, row: x.row } : x)) }));
    setEditor(null);
  };
  const copyPanel = (p) => {
    const text = JSON.stringify(p, null, 2);
    try { localStorage.setItem(CLIP, text); } catch { /* private mode */ }
    setClip(text);
    navigator.clipboard?.writeText(text).catch(() => {});
  };
  const paste = async () => {
    let text = readClip();
    try { text = (await navigator.clipboard.readText()) || text; } catch { /* no permission: the stored copy */ }
    const p = panelFromJSON(text);
    if (!p) { setErr(new Error('The clipboard holds no panel: use Copy panel JSON on a panel first.')); return; }
    mutate((d) => placePanel(d, p));
  };
  const addRow = () => mutate((d) => ({ ...d, rows: [...(d.rows || []), { id: newId('r'), title: 'New row' }] }));
  const setLayouts = (items) => mutate((d) => {
    const at = new Map(items.map((p) => [p.id, p.layout]));
    return { ...d, panels: d.panels.map((p) => (at.has(p.id) ? { ...p, layout: at.get(p.id) } : p)) };
  });
  const moveRow = (i, delta) => mutate((d) => {
    const rows = [...d.rows];
    [rows[i], rows[i + delta]] = [rows[i + delta], rows[i]];
    return { ...d, rows };
  });
  const star = async () => {
    const on = !starred;
    setStarred(on);
    await toggleStar(id, on).catch((x) => { setStarred(!on); setErr(x); });
  };
  const remove = async () => {
    if (!window.confirm(`Delete dashboard "${board.title}"? Its panels are removed; the data stays.`)) return;
    try {
      await api.deleteDashboard(id);
      setDraft(null);
      navigate(link('/dashboards'));
    } catch (x) { setErr(x); }
  };
  const clone = async () => {
    try {
      const out = await api.createDashboard({ ...boardBody(board), title: `${board.title} (copy)`.slice(0, 120) });
      navigate(link(`/dashboards/${out.id}`));
    } catch (x) { setErr(x); }
  };
  const download = async () => {
    try {
      const data = await api.exportDashboard(id);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(board.title);
      a.click();
      URL.revokeObjectURL(url);
    } catch (x) { setErr(x); }
  };

  // Keyboard: e edits and v views the panel under the mouse, a adds a
  // panel, Ctrl/Cmd+S saves, Escape leaves the full-screen panel.
  useEffect(() => {
    const onKey = (e) => {
      if (editor || settingsOpen || typing(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (editing) { e.preventDefault(); save(); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const p = board?.panels.find((x) => x.id === hover.current);
      if (e.key === 'Escape' && full) { setParam({ view: null }); return; }
      if (e.key === 'Escape' && tv) { setParam({ tv: null }); return; }
      if (e.key === 'v' && (p || full)) setParam({ view: full ? null : p.id });
      else if (e.key === 'e' && p && !ro) openEditor(p, p.row || '');
      else if (e.key === 'a' && editing && board.panels.length < MAX_PANELS) openEditor(newPanel('metrics'), '', true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The empty board suggests panels from the account's own data.
  const empty = board && board.panels.length === 0;
  const metricsOn = moduleOn(me, 'metrics');
  const names = useAsync(() => (empty && metricsOn ? api.metricLabels({ label: '__name__', range }).catch(() => ({ values: [] })) : Promise.resolve({ values: [] })), [empty, metricsOn]);
  const suggestions = useMemo(() => quickStarts({ metrics: names.data?.values || [], modules: { logs: moduleOn(me, 'logs'), apm: moduleOn(me, 'apm'), events: moduleOn(me, 'events') } }), [names.data, me]);

  if (res.loading && !saved) return <Page crumbs={[['Dashboards', '/dashboards'], ['Loading']]}><Loading rows={6} /></Page>;
  if (res.error && !saved) return <Page crumbs={[['Dashboards', '/dashboards'], ['Not found']]}><ErrorText error={res.error} /></Page>;
  if (!board) return null;

  const sections = sectionsOf(board);
  const isCollapsed = (row) => (editing ? !!row.collapsed : collapsed[row.id] ?? !!row.collapsed);
  const toggleRow = (row) => (editing
    ? mutate((d) => ({ ...d, rows: d.rows.map((r) => (r.id === row.id ? { ...r, collapsed: !r.collapsed } : r)) }))
    : setCollapsed((c) => ({ ...c, [row.id]: !isCollapsed(row) })));
  const renderPanel = (p, { headProps, resizeHandle }) => (
    <PanelCard panel={p} ctx={ctx} editing={editing} headProps={headProps} onMouseEnter={() => { hover.current = p.id; }}
      menu={(
        <PanelMenu panel={p} canEdit={!ro} editing={editing} rows={board.rows}
          onView={() => setParam({ view: p.id })}
          onEdit={() => openEditor(p, p.row || '')}
          onDuplicate={() => mutate((d) => duplicatePanel(d, p.id))}
          onCopy={() => copyPanel(p)}
          onMove={(row) => mutate((d) => movePanelToRow(d, p.id, row))}
          onRemove={() => mutate((d) => ({ ...d, panels: d.panels.filter((x) => x.id !== p.id) }))} />
      )}>
      {resizeHandle}
    </PanelCard>
  );
  const grid = (
    <div className="dv-sections">
      {sections.map((sec, i) => {
        if (!sec.row && sec.panels.length === 0 && !editing) return null;
        const closed = sec.row && isCollapsed(sec.row);
        const ri = i - 1;
        return (
          <section key={sec.row?.id || 'top'} className="dv-section">
            {sec.row && (
              <RowHeader key={`${sec.row.id}-${sec.row.title}`} row={sec.row} count={sec.panels.length} collapsed={closed} editing={editing}
                onToggle={() => toggleRow(sec.row)}
                onRename={(title) => mutate((d) => ({ ...d, rows: d.rows.map((r) => (r.id === sec.row.id ? { ...r, title } : r)) }))}
                onUp={ri > 0 ? () => moveRow(ri, -1) : null}
                onDown={ri < board.rows.length - 1 ? () => moveRow(ri, 1) : null}
                onRemove={() => mutate((d) => removeRow(d, sec.row.id))}
                onAdd={() => openEditor(newPanel('metrics'), sec.row.id, true)} />
            )}
            {!closed && (sec.panels.length > 0 || editing) && (
              sec.panels.length === 0
                ? <button type="button" className="dv-drop" onClick={() => openEditor(newPanel('metrics'), sec.row?.id || '', true)}>Add a panel here</button>
                : <Grid panels={sec.panels} editing={editing} onLayout={setLayouts} renderPanel={renderPanel} />
            )}
          </section>
        );
      })}
    </div>
  );
  const fullPanel = full && board.panels.find((p) => p.id === full);
  const overlay = fullPanel && (
    <div className="dv-full" role="dialog" aria-label={fullPanel.title}>
      <PanelCard panel={fullPanel} ctx={ctx} menu={<button type="button" className="btn icon sm ghost" title="Close (Esc)" onClick={() => setParam({ view: null })}><X /></button>} />
    </div>
  );

  if (tv) {
    return (
      <div className="db-tv">
        <div className="row db-tv-head">
          <h1 className="grow ellipsis">{board.title}</h1>
          <VariablesBar variables={vars?.variables} values={varValues} onChange={(v) => setParam(Object.fromEntries(Object.entries(v).map(([k, x]) => [`var-${k}`, x])))} range={range} env={env} />
          <button className="btn" onClick={() => setParam({ tv: null })}><X />Exit TV mode</button>
        </div>
        {grid}
        {overlay}
      </div>
    );
  }

  const actions = editing ? (
    <>
      {dirty && <span className="dv-dirty" title="Unsaved changes"><i />Unsaved</span>}
      <AddMenu full={board.panels.length >= MAX_PANELS} canPaste={!!clip}
        onPanel={() => openEditor(newPanel('metrics'), '', true)}
        onText={() => mutate((d) => placePanel(d, { ...newPanel('text'), title: '', layout: { w: 24, h: 4 } }))}
        onRow={() => (board.rows.length < MAX_ROWS ? addRow() : null)}
        onPaste={paste} />
      <button className="btn icon" title="Dashboard settings" onClick={() => setSettingsOpen(true)}><Settings /></button>
      <button className="btn" onClick={discard}>{dirty ? 'Discard' : 'Exit edit'}</button>
      <button className="btn primary" disabled={busy || !dirty || !draft.title.trim()} onClick={save} title="Save (Ctrl+S)"><Save />Save</button>
    </>
  ) : (
    <>
      {zoom && (
        <span className="dv-zoom">
          <span className="ellipsis">{clock(zoom.from)} to {clock(zoom.to)}</span>
          <button type="button" className="btn icon sm ghost" title="Zoom out (double click a chart)" onClick={onZoomOut}><ZoomOut /></button>
        </span>
      )}
      <EnvPicker />
      <TimePicker />
      <RefreshPicker value={refresh ?? settings.refresh ?? '1m'} onChange={setRefresh} onRefresh={() => setTick((n) => n + 1)} />
      <ViewAsCode kind="Dashboard" id={id} label="As code" />
      <button className={`btn icon star${starred ? ' on' : ''}`} title={starred ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={starred} onClick={star}><Star /></button>
      <Popover width={220} label="Dashboard" trigger={(p) => <button {...p} className="btn icon" title="More"><MoreVertical /></button>}>
        <button type="button" onClick={() => setSettingsOpen(true)}><span className="mi"><Settings />Settings</span></button>
        {!ro && <button type="button" onClick={clone}><span className="mi"><Copy />Clone</span></button>}
        {templatesOn && <button type="button" onClick={() => setParam({ tv: '1' })}><span className="mi"><Tv />TV mode</span></button>}
        {templatesOn && <button type="button" onClick={download}><span className="mi"><Download />Export JSON</span></button>}
      </Popover>
      {ro ? <span className="subtle small" title={readOnlyReason(me, 'member')}>Read-only</span>
        : <button className="btn primary" onClick={() => setDraft(structuredClone(saved))}><Pencil />Edit</button>}
    </>
  );

  const titleEl = editing
    ? <input className="dv-title-input" value={draft.title} maxLength={120} aria-label="Dashboard name" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
    : board.title;

  return (
    <Page crumbs={[['Dashboards', '/dashboards'], [board.title]]} actions={actions}>
      <PageHeader title={titleEl} meta={board.description || undefined}
        badge={(
          <Tip label="Keyboard shortcuts" width={300}>
            <div className="dv-keys">
              <span><kbd className="kbd">e</kbd> edit the panel under the mouse</span>
              <span><kbd className="kbd">v</kbd> view it full screen</span>
              <span><kbd className="kbd">a</kbd> add a panel (edit mode)</span>
              <span><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">S</kbd> save</span>
              <span><kbd className="kbd">Esc</kbd> close the editor or the full-screen panel</span>
              <span>Drag across a chart to zoom in, double click to zoom out. Click a legend entry to isolate a series, Ctrl or Cmd+click to add one.</span>
            </div>
          </Tip>
        )} />
      <ErrorText error={err} />
      {!editing && <VariablesBar variables={vars?.variables} values={varValues} range={range} env={env}
        onChange={(vals) => setParams((cur) => {
          const next = new URLSearchParams(cur);
          for (const k of [...next.keys()]) if (k.startsWith('var-')) next.delete(k);
          for (const [k, v] of Object.entries(vals)) next.set(`var-${k}`, v);
          return next;
        }, { replace: true })} />}
      {empty && !editing ? (
        <EmptyBoard canEdit={!ro} suggestions={suggestions} templatesLink={templatesOn ? link('/dashboard-templates') : null}
          onAdd={() => openEditor(newPanel('metrics'), '', true)}
          onText={() => mutate((d) => placePanel(d, { ...newPanel('text'), layout: { w: 24, h: 4 } }))}
          onRow={addRow}
          onPick={(s) => mutate((d) => placePanel(d, { ...newPanel(s.source, s.viz), ...s, key: undefined, id: newId('p') }))} />
      ) : empty && editing && board.rows.length === 0 ? (
        <EmptyBoard canEdit suggestions={suggestions} templatesLink={null}
          onAdd={() => openEditor(newPanel('metrics'), '', true)}
          onText={() => mutate((d) => placePanel(d, { ...newPanel('text'), layout: { w: 24, h: 4 } }))}
          onRow={addRow}
          onPick={(s) => mutate((d) => placePanel(d, { ...newPanel(s.source, s.viz), ...s, key: undefined, id: newId('p') }))} />
      ) : grid}
      {overlay}
      {editor && <PanelEditor initial={editor.panel} ctx={{ ...ctx, onZoom: undefined, onZoomOut: undefined, syncKey: undefined }} onApply={applyPanel} onClose={() => setEditor(null)} />}
      {settingsOpen && (
        <SettingsDrawer board={board} templatesOn={templatesOn} canEdit={!ro}
          onChange={(b) => setDraft(b)}
          onClose={() => setSettingsOpen(false)}
          onDelete={remove}
          onRestored={(b) => { setSaved(normalizeBoard(b)); setDraft(null); setSettingsOpen(false); }} />
      )}
    </Page>
  );
}
