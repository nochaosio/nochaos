import { KeyRound, Layers, Plus, Trash2 } from '../components/icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';

const MAX_PER_ENV = 3;

export default function ApiKeys() {
  const { me } = useMe();
  const ro = !can(me, 'admin');
  const roReason = readOnlyReason(me, 'admin');
  const [params, setParams] = useSearchParams();
  const keys = useAsync(() => api.tokens());
  const envs = useAsync(() => api.environments());
  const [environment, setEnvironment] = useState(params.get('environment') || '');
  const [created, setCreated] = useState(null);
  const [err, setErr] = useState(null);
  const filter = params.get('environment') || '';

  useEffect(() => {
    if (!environment && envs.data?.length) setEnvironment(envs.data[0].name);
  }, [envs.data, environment]);

  const activeIn = (env) => (keys.data || []).filter((t) => !t.revoked_at && t.environment === env).length;
  const rows = useMemo(() => (keys.data || []).filter((t) => !filter || t.environment === filter), [keys.data, filter]);
  const atLimit = environment && activeIn(environment) >= MAX_PER_ENV;

  const create = async (e) => {
    e.preventDefault();
    setErr(null);
    try {
      const res = await api.createToken(environment);
      setCreated({ plain: res.plain, environment });
      keys.reload();
      envs.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const revoke = async (t) => {
    if (!window.confirm(`Revoke key ${t.display}… (${t.environment})? Applications using it are rejected within seconds.`)) return;
    setErr(null);
    try {
      await api.revokeToken(t.id);
      keys.reload();
      envs.reload();
    } catch (x) {
      setErr(x);
    }
  };

  return (
    <Page crumbs={[['Settings'], ['API keys']]}>
      <PageHeader title="API keys" subtitle={<><p>{`Ingestion keys authenticate your OpenTelemetry SDKs and collectors. Each key is scoped to one environment (up to ${MAX_PER_ENV} active keys per environment).`}</p><p>Send the key as <code>Authorization: Bearer oop_…</code>. Revoked keys are rejected at the ingestion edge in under 15 seconds.</p></>} />
      <ErrorText error={keys.error || envs.error || err} />
      {created && (
        <Banner kind="ok" action={<button className="btn sm" onClick={() => setCreated(null)}>Done</button>}>
          <div className="stack-sm">
            <b>New key for <span className="tag">{created.environment}</span>: copy it now, it will not be shown again.</b>
            <CodeBlock>{created.plain}</CodeBlock>
          </div>
        </Banner>
      )}
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <Card className="span2" tight title="Keys"
          hint={filter ? `environment ${filter}` : `${(keys.data || []).filter((t) => !t.revoked_at).length} active`}
          actions={(
            <select className="input" style={{ width: 200 }} value={filter} onChange={(e) => setParams(e.target.value ? { environment: e.target.value } : {}, { replace: true })}>
              <option value="">All environments</option>
              {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
            </select>
          )}>
          {keys.loading && !keys.data ? <Loading /> : rows.length === 0 ? <Empty icon={KeyRound} title="No API keys here yet" /> : (
            <table className="table">
              <thead><tr><th className="first">Key</th><th>Environment</th><th>Status</th><th>Created</th><th className="right last" /></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td className="first"><span className="row"><KeyRound size={14} color="var(--text-3)" /><span className="mono">{t.display}••••••••••••</span></span></td>
                    <td><span className="tag">{t.environment}</span></td>
                    <td>{t.revoked_at ? <span className="badge error" title={`revoked ${ago(t.revoked_at)}`}>Revoked</span> : <span className="badge ok">Active</span>}</td>
                    <td title={date(t.created_at)} className="muted">{ago(t.created_at)}</td>
                    <td className="right last">{!t.revoked_at && !ro && <button className="btn sm danger" onClick={() => revoke(t)}><Trash2 />Revoke</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="New API key">
          <form className="stack" onSubmit={create}>
            <label className="field">
              <span>Environment (scope)</span>
              <select className="input" value={environment} onChange={(e) => setEnvironment(e.target.value)} required>
                {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name} ({activeIn(e.name)}/{MAX_PER_ENV} keys)</option>)}
              </select>
              <span className="subtle small" style={{ fontWeight: 400 }}>
                Data sent with this key always lands in this environment. <Link to="/environments"><Layers size={12} style={{ verticalAlign: -1 }} /> Manage environments</Link>
              </span>
            </label>
            <button type="submit" className="btn primary" disabled={!environment || atLimit || ro} title={roReason || undefined}><Plus />Create API key</button>
            {ro && <span className="subtle small">{roReason}</span>}
            {atLimit && <span className="subtle small">This environment already has {MAX_PER_ENV} active keys. Revoke one first.</span>}
          </form>
        </Card>
      </div>
    </Page>
  );
}
