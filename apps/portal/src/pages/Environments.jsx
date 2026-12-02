import { limitOf, usedOf } from '../lib/edition.js';
import { label } from '../lib/extensions.js';
import { Layers, Plus, Trash2 } from '../components/icons.jsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';

const NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;
const SUGGESTED = ['production', 'staging', 'qa', 'dev'];

export default function Environments() {
  const { me } = useMe();
  const { data, error, loading, reload } = useAsync(() => api.environments());
  const [name, setName] = useState('');
  const [err, setErr] = useState(null);
  const envs = data || [];
  const max = limitOf(me, 'max_environments'); // 0: no limit
  const ro = !can(me, 'admin');
  const roReason = readOnlyReason(me, 'admin');
  const full = (max > 0 && envs.length >= max) || ro;
  const valid = NAME_RE.test(name);

  const create = async (e) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.createEnvironment(name);
      setName('');
      reload();
    } catch (x) {
      setErr(x);
    }
  };
  const remove = async (env) => {
    if (!window.confirm(`Delete environment "${env.name}"? Its data stays until retention expires, but no key can send to it anymore.`)) return;
    setErr(null);
    try {
      await api.deleteEnvironment(env.name);
      reload();
    } catch (x) {
      setErr(x);
    }
  };

  return (
    <Page crumbs={[['Settings'], ['Environments']]}>
      <PageHeader title="Environments" subtitle="Separate dev, QA and production data inside your account. Every API key sends to exactly one environment." />
      <ErrorText error={error || err} />
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <Card className="span2" tight title="Your environments" hint={usedOf(me, envs.length, 'max_environments')}>
          {loading && !data ? <Loading /> : envs.length === 0 ? <Empty icon={Layers} title="No environments" /> : (
            <table className="table">
              <thead><tr><th className="first">Environment</th><th className="right">Active API keys</th><th>Created</th><th className="right last" /></tr></thead>
              <tbody>
                {envs.map((e) => (
                  <tr key={e.name}>
                    <td className="first"><span className="row"><Layers size={14} color="var(--text-3)" /><span className="tag">{e.name}</span></span></td>
                    <td className="right num">{e.active_keys > 0 ? <Link to={`/api-keys?environment=${e.name}`}>{e.active_keys}</Link> : <span className="subtle">0</span>}</td>
                    <td title={date(e.created_at)} className="muted">{ago(e.created_at)}</td>
                    <td className="right last">
                      <span className="row" style={{ justifyContent: 'flex-end' }}>
                        {!ro && <Link className="btn sm" to={`/api-keys?environment=${e.name}`}><Plus />API key</Link>}
                        <button type="button" className="btn sm danger" disabled={ro || e.active_keys > 0 || envs.length <= 1}
                          title={e.active_keys > 0 ? 'Revoke its API keys first' : envs.length <= 1 ? 'An account needs at least one environment' : 'Delete'}
                          onClick={() => remove(e)}><Trash2 /></button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="stack">
          <Card title="New environment">
            <form className="stack" onSubmit={create}>
              <label className="field">
                <span>Name</span>
                <input className="input" placeholder="e.g. staging" value={name} maxLength={32} disabled={full}
                  onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
                <span className="subtle small" style={{ fontWeight: 400 }}>Lowercase letters, digits and dashes. Becomes <code>deployment.environment.name</code>.</span>
              </label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {SUGGESTED.filter((s) => !envs.some((e) => e.name === s)).map((s) => (
                  <button key={s} type="button" className="btn sm" disabled={full} onClick={() => setName(s)}>{s}</button>
                ))}
              </div>
              <button type="submit" className="btn primary" disabled={!valid || full}><Plus />Create environment</button>
              {full && !ro && (() => {
                const r = label('limitReached', { text: 'Environment limit of this installation reached.' }, me, 'environments');
                return <Banner kind="warn" action={r.to ? <Link className="btn sm" to={r.to}>{r.action || 'Open'}</Link> : undefined}>{r.text}</Banner>;
              })()}
              {ro && <span className="subtle small">{roReason}</span>}
            </form>
          </Card>
          <Card title="How it works">
            <ul className="note-list" style={{ gap: 10 }}>
              <li style={{ display: 'block' }}>The environment is <b>enforced by the API key</b>: whatever the SDK sends, data lands in the key's environment.</li>
              <li style={{ display: 'block' }}>All screens filter by environment with the selector in the top bar.</li>
              <li style={{ display: 'block' }}>Environments share the account's storage and retention.</li>
            </ul>
          </Card>
        </div>
      </div>
    </Page>
  );
}
