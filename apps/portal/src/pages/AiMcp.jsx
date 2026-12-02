import { CircleAlert, CircleCheck, KeyRound, Plus, Sparkles, Trash2 } from '../components/icons.jsx';
import { useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, Empty, ErrorText, Field, Loading, PageHeader, Segmented, Tip } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { CLIENTS, EXPIRY_DAYS, KEY_ENV, keyState, snippets, testConnection } from '../lib/mcp.js';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';

const MAX_KEYS = 10;

/** Where AI clients connect: the portal host, /mcp. */
function mcpURL() {
  return `${window.location.origin}/mcp`;
}

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

const stateBadge = { active: ['ok', 'Active'], expired: ['warn', 'Expired'], revoked: ['error', 'Revoked'] };

/** Result of "Test connection": idle, running, ok or failed. */
export function TestResult({ state }) {
  if (!state) return null;
  if (state.running) return <span className="subtle small" role="status">Testing the connection…</span>;
  if (state.ok) {
    return (
      <span className="row small" role="status" style={{ color: 'var(--ok)' }}>
        <CircleCheck size={16} />
        Connected to {state.account ? `"${state.account}"` : 'your account'}{state.environment ? `, environment ${state.environment}` : ''}: {state.tools} tools available.
      </span>
    );
  }
  return (
    <span className="row small" role="alert" style={{ color: 'var(--error)' }}>
      <CircleAlert size={16} />
      Connection failed: {state.error}
    </span>
  );
}

/**
 * Step 2 and 3 for one client: the commands, with the key filled in only
 * when it was just created (shown once), the placeholder otherwise.
 */
export function ConnectSteps({ client, url, plainKey }) {
  return (
    <div className="stack">
      {snippets(client, url, plainKey).map((s) => (
        <div key={s.id} className="stack-sm" data-snippet={s.id}>
          <span className="subtle small">{s.title}</span>
          <CodeBlock>{s.code}</CodeBlock>
        </div>
      ))}
    </div>
  );
}

export default function AiMcp() {
  const { me } = useMe();
  const ro = !can(me, 'admin');
  const roReason = readOnlyReason(me, 'admin');
  const keys = useAsync(() => api.mcpTokens());
  const envs = useAsync(() => api.environments());
  const audit = useAsync(() => (ro ? Promise.resolve([]) : api.mcpAudit(50)));
  const [client, setClient] = useState('claude');
  const [name, setName] = useState('');
  const [env, setEnv] = useState(null);
  const [days, setDays] = useState(30);
  const [created, setCreated] = useState(null);
  const [test, setTest] = useState(null);
  const [pasted, setPasted] = useState('');
  const [err, setErr] = useState(null);
  const envNames = (envs.data || []).map((e) => e.name);
  const scope = env ?? envNames[0] ?? '';
  const active = (keys.data || []).filter((t) => keyState(t) === 'active').length;
  const url = created?.url || mcpURL();

  const create = async (e) => {
    e.preventDefault();
    setErr(null);
    setTest(null);
    try {
      const res = await api.createMcpToken({ name: name.trim(), environment: scope, expires_in_days: days });
      setCreated({ plain: res.plain, name: res.token.name, url: res.url || mcpURL(), environment: res.token.environment, expires: res.token.expires_at });
      setName('');
      keys.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const runTest = async (key) => {
    setTest({ running: true });
    setTest(await testConnection(mcpURL(), key));
    keys.reload();
    audit.reload();
  };
  const revoke = async (t) => {
    if (!window.confirm(`Revoke MCP key "${t.name}" (${t.display}…)? AI clients using it lose access right away.`)) return;
    setErr(null);
    try {
      await api.revokeMcpToken(t.id);
      keys.reload();
    } catch (x) {
      setErr(x);
    }
  };

  return (
    <Page crumbs={[['Settings'], ['AI / MCP']]}>
      <PageHeader title="AI / MCP" subtitle="Connect Claude Code, Codex or any client that speaks the Model Context Protocol, and ask about this account's traces, metrics, logs, errors and alerts in plain language. Keys are read-only: an assistant can look, never change anything. Query results go to your AI vendor, so scope each key to one environment and give it an expiry." />
      <ErrorText error={keys.error || err} />

      <Card title="Connect your AI assistant">
        <div className="mcp-clients" data-testid="clients"><Segmented options={CLIENTS} value={client} onChange={setClient} /></div>
        <div className="steps mcp-steps">
          <div className={`step ${created ? 'done' : ''}`}>
            <div className="step-n">1</div>
            <div className="stack">
              <span className="row"><b>Create a read-only key</b><Tip label="About MCP keys">Each key reads one environment, expires after the days you choose, and can be revoked at any time. It acts as you with the viewer role: removing you from the account also stops your keys. The plaintext is shown once and stored only as a hash.</Tip></span>
              {created ? (
                <Banner kind="ok" action={<button className="btn sm" onClick={() => { setCreated(null); setTest(null); }}>Done</button>}>
                  <div className="stack-sm">
                    <b>Key "{created.name}" created. Copy it now: it will not be shown again.</b>
                    <span className="subtle small">{created.environment ? `Reads ${created.environment} only` : 'Reads every environment'}{created.expires ? `, expires ${date(created.expires)}` : ''}.</span>
                    <CodeBlock>{created.plain}</CodeBlock>
                    <div className="row wrap">
                      <button className="btn sm" onClick={() => runTest(created.plain)} disabled={test?.running}>Test connection</button>
                      <TestResult state={test} />
                    </div>
                  </div>
                </Banner>
              ) : (
                <form className="mcp-form" onSubmit={create}>
                  <Field label="Name">
                    <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="claude-code laptop" required disabled={ro} />
                  </Field>
                  <Field label="Environment">
                    <select className="input" value={scope} onChange={(e) => setEnv(e.target.value)} disabled={ro}>
                      {envNames.map((n) => <option key={n} value={n}>{n}</option>)}
                      <option value="">All environments</option>
                    </select>
                  </Field>
                  <Field label="Expires in">
                    <Segmented options={EXPIRY_DAYS.map((d) => [d, `${d} days`])} value={days} onChange={setDays} disabled={() => ro} />
                  </Field>
                  <div className="mcp-form-submit">
                    <button type="submit" className="btn primary" disabled={!name.trim() || active >= MAX_KEYS || ro} title={roReason || undefined}><Plus />Create key</button>
                  </div>
                  {ro && <span className="subtle small mcp-form-note" data-testid="ro-reason">{roReason}</span>}
                  {active >= MAX_KEYS && <span className="subtle small mcp-form-note">{MAX_KEYS} active keys already. Revoke one first.</span>}
                </form>
              )}
            </div>
          </div>
          <div className="step">
            <div className="step-n">2</div>
            <div className="stack" style={{ minWidth: 0 }}>
              <span className="row"><b>Add the server to {CLIENTS.find(([id]) => id === client)[1]}</b><Tip label="About the setup">{`The commands read the key from the environment variable ${KEY_ENV}, so it never lands in a file you commit. ${created ? 'Your new key is filled in below.' : 'Create a key to have it filled in.'}`}</Tip></span>
              <ConnectSteps client={client} url={url} plainKey={created?.plain} />
            </div>
          </div>
          <div className="step">
            <div className="step-n">3</div>
            <div className="stack" style={{ minWidth: 0 }}>
              <b>Test it</b>
              {!created && (
                <form className="row wrap" onSubmit={(e) => { e.preventDefault(); runTest(pasted.trim()); }}>
                  <input className="input mono" style={{ flex: '1 1 220px', minWidth: 0 }} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste a key: mcp_..." aria-label="MCP key to test" autoComplete="off" />
                  <button className="btn" type="submit" disabled={!pasted.trim().startsWith('mcp_') || test?.running}>Test connection</button>
                </form>
              )}
              {!created && <TestResult state={test} />}
              <span className="subtle small">Then ask your assistant: "List my services with the highest error rate in the last hour".</span>
            </div>
          </div>
        </div>
      </Card>

      <Card tight title="MCP keys" hint={`${active} active`} style={{ marginTop: 16 }}>
        {keys.loading && !keys.data ? <Loading /> : (keys.data || []).length === 0 ? <Empty icon={Sparkles} title="No MCP keys yet" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Name</th><th>Key</th><th>Environment</th><th>Expires</th><th>Last used</th><th>Status</th><th className="right last" /></tr></thead>
              <tbody>
                {keys.data.map((t) => {
                  const st = keyState(t);
                  return (
                    <tr key={t.id}>
                      <td className="first">{t.name}<div className="subtle small">{t.created_by}</div></td>
                      <td><span className="row"><KeyRound size={14} color="var(--text-3)" /><span className="mono">{t.display}••••</span></span></td>
                      <td className="muted">{t.environment || 'all'}</td>
                      <td className="muted" title={t.expires_at ? date(t.expires_at) : undefined}>{t.expires_at ? day(t.expires_at) : 'never'}</td>
                      <td className="muted" title={t.last_used_at ? date(t.last_used_at) : undefined}>{t.last_used_at ? ago(t.last_used_at) : 'never'}</td>
                      <td><span className={`badge ${stateBadge[st][0]}`}>{stateBadge[st][1]}</span></td>
                      <td className="right last">{st === 'active' && !ro && <button className="btn sm danger" onClick={() => revoke(t)}><Trash2 />Revoke</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {!ro && (
        <Card tight title="Recent tool calls" tip="Every call made with an MCP key, kept 30 days: which key, which tool, the route, the answer's status, time and size. Never the questions or the answers." style={{ marginTop: 16 }}>
          {audit.loading && !audit.data ? <Loading rows={2} /> : (audit.data || []).length === 0 ? <Empty title="No calls yet" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first">When</th><th>Key</th><th>Tool</th><th>Route</th><th className="right">Status</th><th className="right">Time</th><th className="right last">Size</th></tr></thead>
                <tbody>
                  {audit.data.map((c, i) => (
                    <tr key={i}>
                      <td className="first muted" title={date(c.at)}>{ago(c.at)}</td>
                      <td>{c.token_name || c.token_id.slice(0, 8)}</td>
                      <td className="mono">{c.tool || '-'}</td>
                      <td className="mono muted">{c.method} {c.route}</td>
                      <td className="right"><span className={`badge ${c.status < 300 ? 'ok' : c.status < 500 ? 'warn' : 'error'}`}>{c.status}</span></td>
                      <td className="right muted">{c.duration_ms} ms</td>
                      <td className="right last muted">{c.bytes < 1024 ? `${c.bytes} B` : `${(c.bytes / 1024).toFixed(1)} KB`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </Page>
  );
}
