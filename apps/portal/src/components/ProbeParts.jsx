import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { Bell, CircleAlert, CircleCheck, FlaskConical, Save } from './icons.jsx';
import { ErrorText, Segmented, useModuleOn } from './ui.jsx';
import { ago, ms } from '../format.js';
import { SEVERITIES } from '../lib/alerts.js';
import { useAsync } from '../lib/hooks.js';
import {
  allowedIntervals, probeBody, bucketState, certDays, certKind, every, labelsText, moduleSummary, parseLabels, PHASES, PROBER_LABEL, TARGET_HINT, TIMEOUTS,
} from '../lib/probes.js';

const time = (iso) => new Date(iso).toLocaleString();

/** One cell per check (list) or per bucket (detail), oldest on the left. */
export function StatusStrip({ cells, tall = false, kind = 'check' }) {
  return (
    <div className={`strip ${tall ? 'tall' : ''}`} role="img" aria-label="Recent checks, oldest first">
      {cells.map((c, i) => {
        if (!c) return <i key={i} title="No check" />;
        if (kind === 'bucket') {
          const st = bucketState(c);
          const label = st === 'empty' ? 'no checks' : `${c.checks - c.failures} of ${c.checks} checks passed`;
          return <i key={i} className={st === 'empty' ? '' : st} title={`${time(c.at)}: ${label}`} />;
        }
        return <i key={i} className={c.success ? 'ok' : 'down'} title={`${time(c.at)}: ${c.success ? 'up' : 'down'}, ${ms(c.duration_ms)}`} />;
      })}
    </div>
  );
}

/** Proportional bar of the phases of one check, with a legend. */
export function PhaseBar({ phases }) {
  const parts = PHASES.map(([k, name, color]) => [name, color, phases?.[k] || 0]).filter(([, , v]) => v > 0);
  const total = parts.reduce((n, [, , v]) => n + v, 0);
  if (!total) return null;
  return (
    <div>
      <div className="phasebar">
        {parts.map(([name, color, v]) => <i key={name} title={`${name}: ${ms(v)}`} style={{ width: `${(v / total) * 100}%`, background: `var(${color})` }} />)}
      </div>
      <div className="phase-legend">
        {parts.map(([name, color, v]) => <span key={name}><b style={{ background: `var(${color})` }} />{name} <span className="num">{ms(v)}</span></span>)}
      </div>
    </div>
  );
}

/** The outcome of one check, as the Test button and the result log show it. */
export function ResultView({ result, target }) {
  const r = result;
  const info = r.info || {};
  const days = certDays(r.cert_expiry);
  const rows = [
    target && ['Target', <span className="mono">{target}</span>],
    r.ip && ['Address', <span className="mono">{r.ip}{info.proxy ? ` through proxy ${info.proxy}` : ''}</span>],
    r.status_code > 0 && ['Status', <span className="mono">{r.status_code}{info.http_version ? ` (${info.http_version})` : ''}</span>],
    info.redirects > 0 && ['Redirects', `${info.redirects}, ended at ${info.final_url || '?'}`],
    info.tls_version && ['TLS', `${info.tls_version}, certificate for ${info.cert_subject || '?'} issued by ${info.cert_issuer || '?'}`],
    days != null && ['Certificate', <span className={`badge ${certKind(days)}`}>{days < 0 ? `expired ${-days} days ago` : `expires in ${days} days`}</span>],
    info.sent > 0 && ['Pings', `${info.received} of ${info.sent} answered (${info.loss_pct || 0}% loss), round trip ${ms(info.rtt_min_ms)} to ${ms(info.rtt_max_ms)}`],
    info.rcode && ['DNS reply', info.rcode],
    info.answers?.length > 0 && ['Answers', <pre className="mono" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{info.answers.join('\n')}</pre>],
    info.last_line && ['Last line read', <span className="mono">{info.last_line}</span>],
    info.body_bytes > 0 && ['Body read', `${info.body_bytes} bytes`],
    r.location && ['From', r.location],
  ].filter(Boolean);
  return (
    <div className="stack-sm">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {r.success ? <span className="badge ok"><CircleCheck />Up</span> : <span className="badge error"><CircleAlert />Down</span>}
        <span className="num strong">{ms(r.duration_ms)}</span>
        {r.at && <span className="subtle small">{ago(r.at)}</span>}
      </div>
      {r.error && <div className="form-error" style={{ margin: 0 }}>{r.error}</div>}
      <PhaseBar phases={info.phases} />
      {rows.length > 0 && <dl className="kv">{rows.map(([k, v]) => [<dt key={`${k}-k`}>{k}</dt>, <dd key={`${k}-v`}>{v}</dd>])}</dl>}
    </div>
  );
}

const FAILURES = [[1, 'the first failure'], [2, '2 failures in a row'], [3, '3 failures in a row'], [5, '5 failures in a row']];

export const blankProbe = { name: '', target: '', module: 'http_2xx', interval_s: 60, timeout_s: 10, environment: '', labels: {}, enabled: true };

/**
 * Create or edit a probe. "Test" checks the target with the chosen module
 * once (nothing is saved). On create it can add an alert on the probe in the
 * same step.
 */
export function ProbeForm({ initial, modules, limits, onSaved, onCancel }) {
  const editing = Boolean(initial?.id);
  const [p, setP] = useState(() => ({ ...blankProbe, ...initial }));
  const [labels, setLabels] = useState(() => labelsText(initial?.labels));
  // The alert offered on create is an alerts-module rule: only while it is on.
  const alertsOn = useModuleOn('alerts');
  const [alert, setAlert] = useState({ on: !editing && alertsOn, failures: 2, severity: 'critical' });
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const [err, setErr] = useState(null);
  const envs = useAsync(() => api.environments().catch(() => []), []);
  const mod = modules.find((m) => m.name === p.module);
  const prober = mod?.prober || 'http';
  const [placeholder, hint] = TARGET_HINT[prober];
  const intervals = allowedIntervals(limits?.min_interval_s || 60);
  const grouped = useMemo(() => {
    const out = [];
    for (const [pr, label] of Object.entries(PROBER_LABEL)) {
      const list = modules.filter((m) => m.prober === pr);
      if (list.length) out.push([label, list]);
    }
    return out;
  }, [modules]);
  const set = (k) => (e) => { setP({ ...p, [k]: e.target.type === 'number' || k.endsWith('_s') ? Number(e.target.value) : e.target.value }); setTest(null); };

  const body = () => probeBody(p, parseLabels(labels));
  const runTest = async () => {
    setTesting(true);
    setErr(null);
    setTest(null);
    try {
      setTest(await api.testProbe({ target: p.target, module: p.module, timeout_s: p.timeout_s }));
    } catch (x) {
      setErr(x);
    } finally {
      setTesting(false);
    }
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const saved = editing ? await api.updateProbe(p.id, body()) : await api.createProbe(body());
      if (!editing && alertsOn && alert.on) {
        try {
          await api.createAlert({
            name: `${saved.name} is down`, kind: 'probe', op: '>=', threshold: alert.failures, window_s: 300, for_s: 0,
            severity: alert.severity, environment: '', enabled: true, config: { probe: saved.id, metric: 'failures' },
          });
        } catch (x) {
          // The probe exists; say why the alert did not and let the user add it later.
          onSaved(saved, `The probe was created, but the alert was not: ${x.message}`);
          return;
        }
      }
      onSaved(saved);
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={save} style={{ gap: 16 }}>
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <label className="field"><span>Name</span>
          <input className="input" maxLength={100} placeholder="e.g. Checkout API" value={p.name} onChange={set('name')} required autoFocus />
        </label>
        <label className="field"><span>Module</span>
          <select className="input" value={p.module} onChange={set('module')}>
            {grouped.map(([label, list]) => (
              <optgroup key={label} label={label}>
                {list.map((m) => <option key={m.name} value={m.name}>{m.name}{m.builtin ? '' : ' (custom)'}</option>)}
              </optgroup>
            ))}
          </select>
          {mod && <span className="subtle small" style={{ textTransform: 'none', letterSpacing: 0, font: 'inherit' }}>{mod.description || moduleSummary(mod)}</span>}
        </label>
      </div>
      <label className="field"><span>Target</span>
        <input className="input mono" placeholder={placeholder} value={p.target} onChange={set('target')} required />
        <span className="subtle small" style={{ textTransform: 'none', letterSpacing: 0, font: 'inherit' }}>{hint} Only public addresses can be probed.</span>
      </label>
      <div className="grid g4" style={{ alignItems: 'end' }}>
        <label className="field"><span>Check every</span>
          <select className="input" value={p.interval_s} onChange={set('interval_s')}>
            {!intervals.some(([v]) => v === p.interval_s) && <option value={p.interval_s}>{every(p.interval_s)}</option>}
            {intervals.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field"><span>Timeout</span>
          <select className="input" value={p.timeout_s} onChange={set('timeout_s')}>
            {TIMEOUTS.filter(([v]) => v < p.interval_s).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field"><span>Environment</span>
          <select className="input" value={p.environment} onChange={set('environment')}>
            <option value="">None</option>
            {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Labels</span>
          <input className="input mono" placeholder="team=payments, tier=1" value={labels} onChange={(e) => setLabels(e.target.value)} />
        </label>
      </div>
      {!editing && alertsOn && (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={alert.on} onChange={(e) => setAlert({ ...alert, on: e.target.checked })} />
            <Bell size={14} /> Alert me after
          </label>
          <select className="input" style={{ width: 200, height: 32 }} disabled={!alert.on} value={alert.failures} onChange={(e) => setAlert({ ...alert, failures: Number(e.target.value) })}>
            {FAILURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <Segmented value={alert.severity} onChange={(severity) => setAlert({ ...alert, severity })} disabled={() => !alert.on} options={SEVERITIES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])} />
        </div>
      )}
      <ErrorText error={err} />
      {test && (
        <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
          <div className="subtle small" style={{ marginBottom: 8 }}>Test result (not saved)</div>
          <ResultView result={test.result} target={test.target} />
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn primary" disabled={busy || !p.name.trim() || !p.target.trim()}>{busy ? <span className="spinner" /> : <Save />}{editing ? 'Save changes' : 'Create probe'}</button>
        <button type="button" className="btn" disabled={testing || !p.target.trim()} onClick={runTest} title="Check the target once with this module; nothing is saved">
          {testing ? <span className="spinner" /> : <FlaskConical />}Test
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
