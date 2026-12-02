import { retentionDays } from '../lib/edition.js';
import { Eraser, Plus, Save, ShieldCheck, Trash2, X } from '../components/icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';
import { activeCount, checkCustom, checkDropKey, DETECTORS, SUGGESTED_DROPS } from '../lib/privacy.js';

const SAMPLE = 'Order 8812 paid by ana.silva@empresa.com.br (CPF 529.982.247-25) with card 4111 1111 1111 1111 from 203.0.113.7, phone (11) 98765-4321';

export default function Privacy() {
  const { me } = useMe();
  const ro = !can(me, 'admin');
  const roReason = readOnlyReason(me, 'admin');
  const saved = useAsync(() => api.privacy(), []);
  const erasures = useAsync(() => api.erasures(), []);
  const [policy, setPolicy] = useState(null);
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState({ name: '', pattern: '', action: 'mask' });
  const [dropKey, setDropKey] = useState('');
  const [sample, setSample] = useState(SAMPLE);
  const [masked, setMasked] = useState(null);
  const [erase, setErase] = useState('');

  useEffect(() => { if (saved.data) setPolicy(saved.data); }, [saved.data]);
  const dirty = useMemo(() => policy && saved.data && JSON.stringify(policy) !== JSON.stringify(saved.data), [policy, saved.data]);

  // Live preview of the unsaved policy against the sample text.
  useEffect(() => {
    if (!policy) return undefined;
    const t = setTimeout(() => {
      api.privacyTest(policy, sample).then((r) => setMasked(r.text)).catch((x) => setMasked(`⚠ ${x.message}`));
    }, 300);
    return () => clearTimeout(t);
  }, [policy, sample]);

  if (!policy) return <Page crumbs={[['Settings'], ['Data privacy']]}><ErrorText error={saved.error} /><Loading rows={8} /></Page>;

  const update = (patch) => { setPolicy((p) => ({ ...p, ...patch })); setOk(false); };
  const setRule = (name, patch) => update({ rules: policy.rules.map((r) => (r.name === name ? { ...r, ...patch } : r)) });
  const customErr = custom.name || custom.pattern ? checkCustom(policy.rules, custom.name, custom.pattern) : null;
  const dropErr = dropKey ? checkDropKey(policy.drop_keys, dropKey) : null;

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const p = await api.savePrivacy(policy);
      saved.reload();
      setPolicy(p);
      setOk(true);
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const addCustom = (e) => {
    e.preventDefault();
    if (customErr) return;
    update({ rules: [...policy.rules, { ...custom, detector: 'custom', enabled: true }] });
    setCustom({ name: '', pattern: '', action: 'mask' });
  };
  const addDrop = (key) => {
    if (checkDropKey(policy.drop_keys, key)) return;
    update({ drop_keys: [...policy.drop_keys, key] });
    setDropKey('');
  };
  const runErase = async (e) => {
    e.preventDefault();
    if (!window.confirm(`Delete every event that contains "${erase}"? This cannot be undone.`)) return;
    setErr(null);
    try {
      await api.erase(erase);
      setErase('');
    } catch (x) {
      setErr(x);
    }
    erasures.reload();
  };

  return (
    <Page crumbs={[['Settings'], ['Data privacy']]} actions={!ro && (
      <button type="button" className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? <span className="spinner" /> : <Save />}Save changes</button>
    )}>
      <PageHeader title="Data privacy (LGPD)" subtitle="Mask personal data and drop sensitive attributes before your telemetry is stored. Applies to traces, logs, metrics and events from the moment you save."
        badge={<span className={`badge ${activeCount(policy) ? 'ok' : ''}`}><ShieldCheck size={12} />{activeCount(policy)} active controls</span>} />
      <ErrorText error={err} />
      {ok && !dirty && <div style={{ marginBottom: 16 }}><Banner kind="ok">Saved. New data is protected within seconds.</Banner></div>}
      {dirty && <div style={{ marginBottom: 16 }}><Banner kind="warn" action={!ro && <button type="button" className="btn sm primary" onClick={save}>Save</button>}>You have unsaved changes.</Banner></div>}
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <div className="span2 stack">
          <Card tight title="Sensitive data detectors" hint="matches are replaced before storage">
            <table className="table">
              <thead><tr><th className="first" style={{ width: 60 }}>On</th><th>Detector</th><th style={{ width: 200 }}>Action</th><th className="last" style={{ width: 40 }} /></tr></thead>
              <tbody>
                {policy.rules.map((r) => (
                  <tr key={r.name}>
                    <td className="first"><input type="checkbox" aria-label={`Enable ${r.name}`} checked={r.enabled} disabled={ro} onChange={(e) => setRule(r.name, { enabled: e.target.checked })} /></td>
                    <td>
                      <div className="strong" style={{ fontWeight: 600 }}>{r.detector === 'custom' ? r.name : DETECTORS[r.detector]?.[0]}</div>
                      <div className="subtle small mono ellipsis" style={{ maxWidth: 420 }}>{r.detector === 'custom' ? r.pattern : DETECTORS[r.detector]?.[1]}</div>
                    </td>
                    <td>
                      <select className="input" value={r.action} disabled={ro} onChange={(e) => setRule(r.name, { action: e.target.value })}>
                        <option value="mask">Mask</option>
                        <option value="hash">Hash (groupable)</option>
                      </select>
                    </td>
                    <td className="last">{r.detector === 'custom' && !ro && <button type="button" className="btn sm ghost icon" title="Remove" onClick={() => update({ rules: policy.rules.filter((x) => x.name !== r.name) })}><Trash2 /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!ro && (
              <form className="row" style={{ padding: 12, gap: 8, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }} onSubmit={addCustom}>
                <input className="input" style={{ width: 150 }} placeholder="rule_name" value={custom.name} maxLength={40} onChange={(e) => setCustom({ ...custom, name: e.target.value.toLowerCase() })} />
                <input className="input mono grow" style={{ minWidth: 200 }} placeholder="Regular expression, e.g. ACC-\d{6}" value={custom.pattern} maxLength={300} onChange={(e) => setCustom({ ...custom, pattern: e.target.value })} />
                <select className="input" style={{ width: 110 }} value={custom.action} onChange={(e) => setCustom({ ...custom, action: e.target.value })}>
                  <option value="mask">Mask</option><option value="hash">Hash</option>
                </select>
                <button type="submit" className="btn" disabled={!custom.name || !!customErr}><Plus />Add pattern</button>
                {customErr && <span className="subtle small" style={{ width: '100%' }}>{customErr}</span>}
              </form>
            )}
          </Card>
          <Card title="Drop attributes" hint="removed from spans, logs, metrics and events">
            <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {policy.drop_keys.length === 0 && <span className="subtle">No attribute is dropped.</span>}
              {policy.drop_keys.map((k) => (
                <span key={k} className="tag" style={{ gap: 4 }}>{k}{!ro && <button type="button" className="btn sm ghost icon" style={{ height: 16, width: 16 }} title="Remove" onClick={() => update({ drop_keys: policy.drop_keys.filter((x) => x !== k) })}><X size={11} /></button>}</span>
              ))}
            </div>
            {!ro && (
              <>
                <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); addDrop(dropKey.trim()); }}>
                  <input className="input mono grow" placeholder="attribute key, e.g. http.request.header.cookie" value={dropKey} maxLength={200} onChange={(e) => setDropKey(e.target.value.trim())} />
                  <button type="submit" className="btn" disabled={!dropKey || !!dropErr}><Plus />Add</button>
                </form>
                {dropErr && <div className="subtle small" style={{ marginTop: 6 }}>{dropErr}</div>}
                <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  {SUGGESTED_DROPS.filter((k) => !policy.drop_keys.includes(k)).map((k) => <button key={k} type="button" className="btn sm" onClick={() => addDrop(k)}><Plus />{k}</button>)}
                </div>
              </>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="Try it" hint="with the settings on this page">
            <div className="stack">
              <textarea className="input" rows={4} value={sample} maxLength={10000} onChange={(e) => setSample(e.target.value)} />
              <div className="cond" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', padding: 10, background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', minHeight: 60 }}>{masked ?? '…'}</div>
            </div>
          </Card>
          <Card title="Right to erasure" hint="LGPD art. 18">
            <form className="stack" onSubmit={runErase}>
              <span className="subtle small">Deletes every <b>event</b> containing the value (e.g. a customer's e-mail or CPF). Logs, traces and metrics cannot be deleted selectively: they expire with the retention of your data{retentionDays(me, 'logs') ? ` (${retentionDays(me, 'logs')} days)` : ''}, so mask personal data above before it is stored.</span>
              <input className="input" placeholder="value to erase (5+ characters)" value={erase} maxLength={200} disabled={ro} onChange={(e) => setErase(e.target.value)} />
              <button type="submit" className="btn danger" disabled={ro || erase.trim().length < 5}><Eraser />Erase matching events</button>
            </form>
          </Card>
          <Card tight title="Erasure requests" hint="the erased value is not stored">
            {erasures.loading && !erasures.data ? <Loading rows={2} /> : (erasures.data || []).length === 0 ? <Empty title="No requests yet" /> : (
              <table className="table">
                <tbody>
                  {erasures.data.map((e) => (
                    <tr key={e.id}>
                      <td className="first mono small">#{e.id}</td>
                      <td><span className={`badge ${e.status === 'failed' ? 'error' : 'ok'}`} title={e.detail}>{e.status}</span></td>
                      <td className="right last muted small" title={date(e.requested_at)}>{ago(e.requested_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}
