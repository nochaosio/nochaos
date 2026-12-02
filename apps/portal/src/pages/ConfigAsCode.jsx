import { useRef, useState } from 'react';
import { api } from '../api.js';
import { Braces, Copy, Download, KeyRound, Play, Plus, Trash2, Upload } from '../components/icons.jsx';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, Empty, ErrorText, Field, Loading, PageHeader, Segmented, Tip } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useAsync } from '../lib/hooks.js';
import { keyState } from '../lib/mcp.js';
import {
  CONFIG_KINDS, FORMATS, actionClass, changeCount, changeText, confirmText, errorWhere, exportPath, guessFormat, planErrors, sortPlan,
} from '../lib/configcode.js';
import { useMe } from '../lib/context.jsx';
import { moduleOn } from '../lib/features.js';
import { can, readOnlyReason } from '../lib/roles.js';

/**
 * Settings, Configuration as code: export the account as YAML or JSON, and
 * plan or apply a document (docs/config-as-code.md).
 */
export default function ConfigAsCode() {
  const { me } = useMe();
  const kinds = CONFIG_KINDS.filter(([, , module]) => !module || moduleOn(me, module));
  return (
    <Page crumbs={[['Settings'], ['Configuration as code']]}>
      <PageHeader title="Configuration as code"
        subtitle={<>Dashboards, alert rules, heartbeats, SLOs, probes, notification channels and notebooks as YAML or JSON documents you keep in Git. Export what the account has, change it, plan to see what would change, then apply. An export applied as is changes nothing. Secrets never leave: they show as {'${secret:...}'} placeholders that keep the stored value.</>} />
      <div className="stack">
        <ExportCard kinds={kinds} />
        <DocumentCard me={me} />
        <KeysCard me={me} />
      </div>
    </Page>
  );
}

function ExportCard({ kinds }) {
  const [format, setFormat] = useState('yaml');
  const [kind, setKind] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);
  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(await api.configExport(exportPath({ format, kind })));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title="Export" tip="Every resource of the kinds whose module is on for this account, each with a stable metadata.name. Resources never applied get a name from their title.">
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <Segmented options={FORMATS} value={format} onChange={setFormat} />
        <select className="input" style={{ width: 220 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          <option value="">Every kind</option>
          {kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <a className="btn primary" href={exportPath({ format, kind, download: true })} download><Download />Download</a>
        <button type="button" className="btn" onClick={copy}><Copy />{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <ErrorText error={error} />
    </Card>
  );
}

function DocumentCard({ me }) {
  const ro = !can(me, 'member');
  const [text, setText] = useState('');
  const [file, setFile] = useState('');
  const [prune, setPrune] = useState(false);
  const [plan, setPlan] = useState(null);
  const [applied, setApplied] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const fileRef = useRef(null);

  const body = (extra = {}) => ({ format: guessFormat(text, file), document: text, prune, ...extra });
  const edit = (t) => {
    setText(t);
    setPlan(null);
    setApplied(null);
    setError(null);
  };
  const load = async (f) => {
    setFile(f.name);
    edit(await f.text());
  };
  const loadExport = async () => {
    try {
      setFile('');
      edit(await api.configExport(exportPath({ format: 'yaml' })));
    } catch (e) {
      setError(e);
    }
  };
  const run = async (what) => {
    setBusy(what);
    setError(null);
    setApplied(null);
    try {
      if (what === 'plan') {
        setPlan(await api.configPlan(body()));
        return;
      }
      // Plan first: the confirmation says how many resources go.
      const p = await api.configPlan(body());
      setPlan(p);
      if (changeCount(p.summary) === 0) {
        setApplied({ summary: p.summary, none: true });
        return;
      }
      const ask = confirmText(p.summary);
      if (ask && !window.confirm(ask)) return;
      const res = await api.configApply(body());
      setPlan(res);
      setApplied(res);
    } catch (e) {
      setPlan(null);
      setError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title="Plan and apply"
      tip={<>Paste a document or open a file (YAML stream with ---, or JSON). Plan compares it with the account and changes nothing. Apply runs the whole document in one transaction: if one resource fails, nothing changes. With prune, resources of the document's kinds that the document does not have are deleted. Notification channels need the admin role.</>}
      actions={<>
        <button type="button" className="btn" onClick={loadExport}><Braces />Start from an export</button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Upload />Open file</button>
        <input ref={fileRef} type="file" accept=".yaml,.yml,.json,application/json,application/yaml,text/yaml" hidden
          onChange={(e) => { if (e.target.files[0]) load(e.target.files[0]); e.target.value = ''; }} />
      </>}>
      <div className="stack-sm">
        <Field label={file ? `Document (${file})` : 'Document'}>
          <textarea className="input cac-editor" spellCheck={false} value={text} onChange={(e) => edit(e.target.value)}
            placeholder={'apiVersion: nochaos.io/v1\nkind: Dashboard\nmetadata:\n  name: checkout\nspec:\n  title: Checkout\n  panels: []'} aria-label="Document" />
        </Field>
        <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prune} onChange={(e) => { setPrune(e.target.checked); setPlan(null); }} />
            <span>Prune</span>
          </label>
          <Tip label="About prune">Deletes the resources of the kinds in the document that the document does not list. Off by default; apply asks before deleting.</Tip>
          <span className="grow" />
          <button type="button" className="btn" disabled={!text.trim() || Boolean(busy)} onClick={() => run('plan')}><Play />{busy === 'plan' ? 'Planning' : 'Plan'}</button>
          <button type="button" className="btn primary" disabled={!text.trim() || Boolean(busy) || ro} title={readOnlyReason(me, 'member') || undefined}
            onClick={() => run('apply')}>{busy === 'apply' ? 'Applying' : 'Apply'}</button>
        </div>
        {applied && (applied.none
          ? <Banner kind="info">Nothing to apply: the account already matches the document.</Banner>
          : <Banner kind="ok">Applied: {applied.summary.create} created, {applied.summary.update} updated, {applied.summary.delete} deleted.</Banner>)}
        {error && <PlanErrors error={error} />}
        {plan && <PlanTable plan={plan} />}
      </div>
    </Card>
  );
}

function PlanErrors({ error }) {
  const list = planErrors(error);
  if (!error.body?.errors) return <ErrorText error={error} />;
  return (
    <div className="stack-sm">
      <Banner kind="error">{list.length === 1 ? 'The document has a problem: nothing was changed.' : `The document has ${list.length} problems: nothing was changed.`}</Banner>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th className="first">Where</th><th className="last">Problem</th></tr></thead>
          <tbody>
            {list.map((e, i) => (
              <tr key={i}>
                <td className="first mono small">{errorWhere(e) || 'request'}</td>
                <td className="last" style={{ whiteSpace: 'normal' }}>{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PlanTable({ plan }) {
  const s = plan.summary || {};
  const items = sortPlan(plan.items);
  if (items.length === 0) return <Empty icon={Braces} title="The document has no resources" />;
  return (
    <div className="stack-sm">
      <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="badge ok">{s.create || 0} create</span>
        <span className="badge info">{s.update || 0} update</span>
        <span className="badge error">{s.delete || 0} delete</span>
        <span className="badge">{s.unchanged || 0} unchanged</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th className="first" style={{ width: 110 }}>Action</th><th>Kind</th><th>Name</th><th className="last">Changes</th></tr>
          </thead>
          <tbody>
            {items.map((a) => (
              <tr key={`${a.kind}/${a.name}`} className={a.action === 'unchanged' ? 'muted' : undefined}>
                <td className="first"><span className={`badge ${actionClass(a.action)}`}>{a.action}</span></td>
                <td>{a.kind}</td>
                <td className="mono small">{a.name}</td>
                <td className="last small" style={{ whiteSpace: 'normal' }}>
                  {(a.changes || []).length > 0
                    ? <ul className="cac-changes">{a.changes.map((c, i) => <li key={i} className="mono">{changeText(c)}</li>)}</ul>
                    : <span className="subtle">{a.action === 'create' ? 'new' : a.action === 'delete' ? 'not in the document' : ''}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const KEY_EXPIRY = [[30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'Never']];
const KEY_BADGE = { active: ['ok', 'Active'], expired: ['warn', 'Expired'], revoked: ['error', 'Revoked'] };
const MAX_CONFIG_KEYS = 10;

/** Keys for CI: export and plan (read) or apply too (write), shown once. */
function KeysCard({ me }) {
  const ro = !can(me, 'member');
  const keys = useAsync(() => (ro ? Promise.resolve([]) : api.configKeys()));
  const [name, setName] = useState('');
  const [write, setWrite] = useState(false);
  const [days, setDays] = useState(90);
  const [created, setCreated] = useState(null);
  const [err, setErr] = useState(null);
  const active = (keys.data || []).filter((t) => keyState(t) === 'active').length;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const create = async (e) => {
    e.preventDefault();
    setErr(null);
    try {
      const res = await api.createConfigKey({ name: name.trim(), write, expires_in_days: days });
      setCreated({ plain: res.plain, name: res.token.name, write: res.token.write });
      setName('');
      keys.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const revoke = async (t) => {
    if (!window.confirm(`Revoke configuration key "${t.name}" (${t.display}...)? Pipelines using it stop at once.`)) return;
    setErr(null);
    try {
      await api.revokeConfigKey(t.id);
      keys.reload();
    } catch (x) {
      setErr(x);
    }
  };
  if (ro) return null;
  const ci = `curl -fsS -X POST ${origin}/api/config/${created?.write ? 'apply' : 'plan'} \\
  -H "Authorization: Bearer $NOCHAOS_CONFIG_KEY" -H "Content-Type: application/json" \\
  --data "$(jq -Rs '{format: "yaml", document: .}' nochaos.yaml)"`;
  return (
    <Card title="Keys for CI" hint={`${active} active`}
      tip="A pipeline sends a key as a Bearer token to export, plan and, with the write scope, apply. It acts as you, never above your current role, only on configuration routes. The plaintext is shown once and stored as a hash.">
      <ErrorText error={keys.error || err} />
      {created ? (
        <Banner kind="ok" action={<button type="button" className="btn sm" onClick={() => setCreated(null)}>Done</button>}>
          <div className="stack-sm" style={{ minWidth: 0 }}>
            <b>Key "{created.name}" created ({created.write ? 'plan and apply' : 'export and plan'}). Copy it now: it will not be shown again.</b>
            <CodeBlock>{created.plain}</CodeBlock>
            <span className="subtle small">Store it as the CI secret NOCHAOS_CONFIG_KEY, then:</span>
            <CodeBlock>{ci}</CodeBlock>
          </div>
        </Banner>
      ) : (
        <form className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }} onSubmit={create}>
          <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="github actions" required /></Field>
          <Field label="Scope"><Segmented options={[['read', 'Export and plan'], ['write', 'Plan and apply']]} value={write ? 'write' : 'read'} onChange={(v) => setWrite(v === 'write')} /></Field>
          <Field label="Expires in"><Segmented options={KEY_EXPIRY} value={days} onChange={setDays} /></Field>
          <button type="submit" className="btn primary" disabled={!name.trim() || active >= MAX_CONFIG_KEYS}><Plus />Create key</button>
        </form>
      )}
      {keys.loading && !keys.data ? <Loading /> : (keys.data || []).length === 0 ? null : (
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="table">
            <thead><tr><th className="first">Name</th><th>Key</th><th>Scope</th><th>Expires</th><th>Last used</th><th>Status</th><th className="right last" /></tr></thead>
            <tbody>
              {keys.data.map((t) => {
                const st = keyState(t);
                return (
                  <tr key={t.id}>
                    <td className="first">{t.name}<div className="subtle small">{t.created_by}</div></td>
                    <td><span className="row"><KeyRound size={14} color="var(--text-3)" /><span className="mono">{t.display}...</span></span></td>
                    <td className="muted">{t.write ? 'plan and apply' : 'export and plan'}</td>
                    <td className="muted" title={t.expires_at ? date(t.expires_at) : undefined}>{t.expires_at ? date(t.expires_at) : 'never'}</td>
                    <td className="muted">{t.last_used_at ? ago(t.last_used_at) : 'never'}</td>
                    <td><span className={`badge ${KEY_BADGE[st][0]}`}>{KEY_BADGE[st][1]}</span></td>
                    <td className="right last">{st === 'active' && <button type="button" className="btn sm danger" onClick={() => revoke(t)}><Trash2 />Revoke</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
