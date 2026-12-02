import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Check, Download, Upload, X } from './icons.jsx';
import { Banner, ErrorText } from './ui.jsx';
import { PlanTable } from '../pages/ConfigAsCode.jsx';
import { alertsOnly, ALERT_TEMPLATE } from '../lib/alertscode.js';
import { changeCount, exportPath, guessFormat } from '../lib/configcode.js';

/**
 * Alert rules as code: a YAML (or JSON) editor, a file to open, Plan to see
 * what would change and Apply to run it in one transaction. Only AlertRule
 * documents are accepted here, and nothing is ever deleted (no prune): an
 * import adds and updates rules. Settings, Configuration as code covers
 * every kind and pruning.
 */
export function AlertsCodeEditor({ initial = '', onApplied, ro = false }) {
  const [text, setText] = useState(initial);
  const [file, setFile] = useState('');
  const [plan, setPlan] = useState(null);
  const [applied, setApplied] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const body = () => ({ format: guessFormat(text, file), document: text, prune: false });
  const edit = (t) => { setText(t); setPlan(null); setApplied(null); setErr(null); };

  const doPlan = async () => {
    setBusy(true); setErr(null); setApplied(null);
    try {
      const p = await api.configPlan(body());
      const bad = alertsOnly(p);
      if (bad) { setPlan(null); setErr(new Error(bad)); return null; }
      setPlan(p);
      return p;
    } catch (e) { setErr(e); setPlan(null); return null; } finally { setBusy(false); }
  };
  const doApply = async () => {
    const p = plan || await doPlan();
    if (!p) return;
    if (changeCount(p.summary) === 0) { setApplied({ none: true, summary: p.summary }); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api.configApply(body());
      setApplied({ summary: res.summary || p.summary });
      setPlan(null);
      onApplied?.(res);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const open = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f.name);
    edit(await f.text());
    e.target.value = '';
  };

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <input ref={input} type="file" accept=".yaml,.yml,.json,application/json,text/yaml" hidden onChange={open} />
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={ro}><Upload />Open file</button>
        {file && <span className="subtle small mono">{file}</span>}
        <span className="grow" />
        <button type="button" className="btn" onClick={doPlan} disabled={busy || !text.trim()}>Plan</button>
        <button type="button" className="btn primary" onClick={doApply} disabled={ro || busy || !text.trim()}><Check />Apply</button>
      </div>
      <textarea className="input mono alerts-code" spellCheck={false} value={text} onChange={(e) => edit(e.target.value)} disabled={ro}
        aria-label="Alert rules as YAML or JSON" placeholder="apiVersion: nochaos.io/v1&#10;kind: AlertRule&#10;..." />
      <ErrorText error={err} />
      {applied && (applied.none
        ? <Banner kind="info">Nothing to change: the account already has these rules as written.</Banner>
        : <Banner kind="ok">Applied: {applied.summary?.create || 0} created, {applied.summary?.update || 0} updated.</Banner>)}
      {plan && <PlanTable plan={plan} />}
    </div>
  );
}

/** Alerts page: download every rule as a file, or import one (a dialog). */
export function AlertsFileActions({ ro, onImported }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <a className="btn" href={exportPath({ format: 'yaml', kind: 'AlertRule', download: true })} download="alert-rules.yaml" title="Every alert rule as a YAML file"><Download />Export</a>
      {!ro && <button type="button" className="btn" onClick={() => setOpen(true)} title="Add or update rules from a YAML or JSON file"><Upload />Import</button>}
      {open && (
        <div className="palette-backdrop" onClick={() => setOpen(false)} role="presentation">
          <div className="card cac-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Import alert rules">
            <div className="card-header">
              <h2>Import alert rules</h2>
              <button type="button" className="btn ghost icon" onClick={() => setOpen(false)} aria-label="Close"><X /></button>
            </div>
            <div className="card-body">
              <p className="subtle small" style={{ marginTop: 0 }}>Open a file exported from here (or from Configuration as code) or paste it. Rules with the same name are updated, new ones are created, none is deleted. Plan shows the changes first.</p>
              <AlertsCodeEditor onApplied={() => onImported?.()} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export { ALERT_TEMPLATE };
