import { useState } from 'react';
import { api } from '../api.js';
import { Plus, ShieldCheck as Shield, Trash2 } from './icons.jsx';
import { Banner, Card, Empty, ErrorText, Loading, Segmented } from './ui.jsx';
import ViewAsCode from './ViewAsCode.jsx';
import { FEATURE_HINT, FEATURE_LABEL, LEVELS, permissionSummary } from '../lib/profiles.js';

/**
 * Access profiles: per-feature permissions that narrow a member's role
 * (none, read or write per feature; a feature left on "Role" keeps what the
 * role allows). Admins create and edit them here or as YAML (kind
 * AccessProfile); members get one in the table above.
 */
export default function AccessProfiles({ data, reload, admin }) {
  const [edit, setEdit] = useState(null); // null | profile being edited ({} = new)
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const features = data?.features || [];
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body = { name: edit.name, description: edit.description || '', permissions: edit.permissions || {} };
      if (edit.id) await api.updateProfile(edit.id, body); else await api.createProfile(body);
      setEdit(null);
      reload();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete the access profile "${p.name}"? ${p.members ? `${p.members} member(s) go back to what their role allows.` : ''}`)) return;
    setErr(null);
    try { await api.deleteProfile(p.id); reload(); } catch (x) { setErr(x); }
  };
  const setLevel = (f, lvl) => {
    const permissions = { ...(edit.permissions || {}) };
    if (lvl === 'role') delete permissions[f]; else permissions[f] = lvl;
    setEdit({ ...edit, permissions });
  };
  return (
    <Card tight title="Access profiles" hint="per-feature permissions on top of the role"
      actions={<>{admin && <ViewAsCode kind="AccessProfile" label="As code" />}{admin && !edit && <button type="button" className="btn sm primary" onClick={() => setEdit({ name: '', description: '', permissions: {} })}><Plus />New profile</button>}</>}>
      <ErrorText error={err} />
      {!data ? <Loading rows={3} /> : edit ? (
        <div className="ap-edit">
          <div className="ap-head">
            <label className="fn-field"><span className="fn-label">Name</span>
              <input className="input" maxLength={60} autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Logs reader" /></label>
            <label className="fn-field"><span className="fn-label">Description <span className="subtle">(optional)</span></span>
              <input className="input" maxLength={300} value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Support: reads logs and traces, changes nothing" /></label>
          </div>
          <div className="ap-matrix" role="table" aria-label="Permissions per feature">
            {features.map((f) => (
              <div key={f} className="ap-row" role="row">
                <span className="ap-feature" role="cell" title={FEATURE_HINT[f] || FEATURE_LABEL[f] || f}>{FEATURE_LABEL[f] || f}</span>
                <Segmented value={edit.permissions?.[f] || 'role'} onChange={(v) => setLevel(f, v)} options={LEVELS} />
              </div>
            ))}
          </div>
          <div className="form-foot">
            <span className="subtle small grow">{permissionSummary(edit.permissions)}</span>
            <button type="button" className="btn" onClick={() => { setEdit(null); setErr(null); }}>Cancel</button>
            <button type="button" className="btn primary" disabled={busy || !edit.name.trim()} onClick={save}><Shield />{edit.id ? 'Save profile' : 'Create profile'}</button>
          </div>
        </div>
      ) : data.profiles.length === 0 ? (
        <Empty icon={Shield} title="No access profiles yet">{admin ? 'Create one to give members only some features, or read-only access to them.' : 'Admins create them.'}</Empty>
      ) : (
        <table className="table">
          <thead><tr><th className="first">Profile</th><th>Permissions</th><th className="right">Members</th><th className="right last" /></tr></thead>
          <tbody>
            {data.profiles.map((p) => (
              <tr key={p.id}>
                <td className="first"><span className="strong">{p.name}</span>{p.description && <div className="subtle small">{p.description}</div>}</td>
                <td className="small">{permissionSummary(p.permissions)}</td>
                <td className="right num">{p.members}</td>
                <td className="right last">{admin && <span className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="button" className="btn sm" onClick={() => setEdit({ ...p })}>Edit</button>
                  <button type="button" className="btn sm ghost icon danger" title="Delete profile" onClick={() => remove(p)}><Trash2 /></button>
                </span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!edit && data?.profiles?.length > 0 && <div style={{ padding: '10px 16px 14px' }}><Banner kind="info">Owners and admins never hold a profile. A profile only takes away: a feature on "Role" keeps what the member's role allows.</Banner></div>}
    </Card>
  );
}
