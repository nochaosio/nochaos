import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { ago } from '../../format.js';
import { parseTags } from '../../lib/boards.js';
import { RANGES } from '../../lib/context.jsx';
import { useAsync } from '../../lib/hooks.js';
import { REFRESH } from '../../lib/panels.js';
import { VariablesEditor } from '../DashboardVars.jsx';
import { History, Trash2, X } from '../icons.jsx';
import { ErrorText, Field, Segmented } from '../ui.jsx';

/** Version history: the saves of a dashboard, any of them restorable. */
function Versions({ id, onRestored, canEdit }) {
  const list = useAsync(() => api.dashboardVersions(id), [id]);
  const [err, setErr] = useState(null);
  if (list.error) return <p className="subtle small">{list.error.status === 404 || list.error.status === 405 ? 'Version history is not available on this server yet.' : list.error.message}</p>;
  if (!list.data) return <p className="subtle small">Loading versions...</p>;
  const restore = async (v) => {
    if (!window.confirm(`Restore version ${v}? The current dashboard is kept as a version too.`)) return;
    try {
      onRestored(await api.restoreDashboardVersion(id, v));
    } catch (x) { setErr(x); }
  };
  return (
    <div className="sd-versions">
      <ErrorText error={err} />
      {list.data.map((v) => (
        <div key={v.version} className="sd-version">
          <span className="sd-vnum">v{v.version}</span>
          <span className="grow">
            <span className="ellipsis">{v.title}</span>
            <span className="subtle small">{v.created_by || 'someone'}, {ago(v.created_at)}, {v.panels} panels</span>
          </span>
          {v.current ? <span className="tag">current</span> : canEdit && <button type="button" className="btn sm" onClick={() => restore(v.version)}><History />Restore</button>}
        </div>
      ))}
    </div>
  );
}

/**
 * Dashboard settings in a side drawer: name, description, tags, default
 * time range, auto refresh, shared crosshair, variables and versions.
 * Changes go to the draft like any other edit.
 */
export default function SettingsDrawer({ board, onChange, onClose, onDelete, onRestored, templatesOn, canEdit }) {
  const [tab, setTab] = useState('general');
  const [tags, setTags] = useState((board.tags || []).join(', '));
  const s = board.settings || {};
  const setS = (patch) => {
    const next = { ...s, ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    onChange({ ...board, settings: next });
  };
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !document.querySelector('.menu.floating')) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const tabs = [['general', 'General'], ...(templatesOn ? [['variables', 'Variables']] : []), ['versions', 'Versions']];
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Dashboard settings">
        <header className="drawer-head">
          <h2>Dashboard settings</h2>
          <button type="button" className="btn icon" aria-label="Close" onClick={onClose}><X /></button>
        </header>
        <div className="pe-tabs">
          {tabs.map(([k, l]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div className="drawer-body">
          {tab === 'general' && <>
            <Field label="Name"><input className="input" maxLength={120} value={board.title} disabled={!canEdit} onChange={(e) => onChange({ ...board, title: e.target.value })} /></Field>
            <Field label="Description"><textarea className="input" rows={3} maxLength={1000} value={board.description || ''} disabled={!canEdit} onChange={(e) => onChange({ ...board, description: e.target.value })} /></Field>
            <Field label="Tags" hint="Separated by commas"><input className="input" value={tags} disabled={!canEdit} onChange={(e) => { setTags(e.target.value); onChange({ ...board, tags: parseTags(e.target.value) }); }} /></Field>
            <Field label="Default time range">
              <select className="input" value={s.time_range || ''} disabled={!canEdit} onChange={(e) => setS({ time_range: e.target.value })}>
                <option value="">Keep the current range</option>
                {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Field>
            <Field label="Auto refresh">
              <select className="input" value={s.refresh || ''} disabled={!canEdit} onChange={(e) => setS({ refresh: e.target.value })}>
                <option value="">Every minute (default)</option>
                {REFRESH.map(([k, l]) => <option key={k} value={k}>{k === 'off' ? 'Off' : `Every ${l}`}</option>)}
              </select>
            </Field>
            <Field label="Shared crosshair" hint="Hovering one chart shows the same moment on every chart of the dashboard">
              <Segmented value={s.crosshair || 'off'} onChange={(v) => canEdit && setS({ crosshair: v === 'off' ? '' : v })}
                options={[['off', 'Off'], ['crosshair', 'Crosshair'], ['tooltip', 'Crosshair and tooltip']]} />
            </Field>
            {canEdit && onDelete && (
              <div className="sd-danger">
                <button type="button" className="btn danger sm" onClick={onDelete}><Trash2 />Delete dashboard</button>
              </div>
            )}
          </>}
          {tab === 'variables' && <VariablesEditor variables={board.variables || []} onChange={(variables) => onChange({ ...board, variables })} />}
          {tab === 'versions' && <Versions id={board.id} canEdit={canEdit} onRestored={onRestored} />}
        </div>
      </aside>
    </>
  );
}
