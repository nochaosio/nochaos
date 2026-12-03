import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Copy, FlaskConical, Pencil, Plus, Save, Shapes, Target, Trash2, X } from '../components/icons.jsx';
import { ResultView } from '../components/ProbeParts.jsx';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Loading, PageHeader, Segmented } from '../components/ui.jsx';
import { useMe } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import { blankModule, headersText, lines, moduleSummary, parseCodes, parseHeaders, PROBER_LABEL, PROBERS, TARGET_HINT } from '../lib/probes.js';
import { can, readOnlyReason } from '../lib/roles.js';

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const QTYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'PTR', 'CAA'];
const RCODES = ['NOERROR', 'NXDOMAIN', 'SERVFAIL', 'REFUSED', 'FORMERR', 'NOTIMP'];
const SECRET = '********';

const Hint = ({ children }) => <span className="subtle small" style={{ textTransform: 'none', letterSpacing: 0, font: 'inherit' }}>{children}</span>;
const Check = ({ label, checked, onChange, disabled }) => (
  <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);

function HTTPFields({ c, set }) {
  const [auth, setAuth] = useState(c.bearer_token ? 'bearer' : c.basic_auth ? 'basic' : 'none');
  const headerChecks = (c.fail_if_header_not_matches || []).map((h) => `${h.header}: ${h.regexp}`).join('\n');
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid g4" style={{ alignItems: 'end' }}>
        <label className="field"><span>Method</span>
          <select className="input" value={c.method || 'GET'} onChange={(e) => set({ method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
        </label>
        <label className="field"><span>Accepted status codes</span>
          <input className="input mono" placeholder="any 2xx" defaultValue={(c.valid_status_codes || []).join(', ')} onBlur={(e) => set({ valid_status_codes: parseCodes(e.target.value) })} />
        </label>
        <label className="field"><span>IP version</span>
          <select className="input" value={c._ip || ''} onChange={(e) => set({ _ip: e.target.value })}>
            <option value="">IPv4, then IPv6</option><option value="ip4">IPv4 only</option><option value="ip6">IPv6 only</option>
          </select>
        </label>
        <div className="stack-sm"><Check label="Follow redirects" checked={!c.no_follow_redirects} onChange={(v) => set({ no_follow_redirects: !v })} /></div>
      </div>
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <label className="field"><span>Request headers</span>
          <textarea className="input mono" rows={3} style={{ height: 'auto' }} placeholder={'Accept: application/json\nX-Api-Version: 2'} defaultValue={headersText(c.headers)} onBlur={(e) => set({ headers: parseHeaders(e.target.value) })} />
          <Hint>One per line, "Name: value". A Host header overrides the host sent.</Hint>
        </label>
        <label className="field"><span>Request body</span>
          <textarea className="input mono" rows={3} style={{ height: 'auto' }} placeholder={'{"ping": true}'} disabled={['GET', 'HEAD'].includes(c.method || 'GET')} value={c.body || ''} onChange={(e) => set({ body: e.target.value })} />
          <Hint>Sent with POST, PUT, PATCH, DELETE and OPTIONS; set a Content-Type header too.</Hint>
        </label>
      </div>
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="stack-sm">
          <div className="field"><span>Authentication</span>
            <Segmented value={auth} onChange={(v) => { setAuth(v); set({ basic_auth: v === 'basic' ? (c.basic_auth || { username: '', password: '' }) : undefined, bearer_token: v === 'bearer' ? (c.bearer_token || '') : undefined }); }}
              options={[['none', 'None'], ['basic', 'Basic'], ['bearer', 'Bearer token']]} />
          </div>
          {auth === 'basic' && (
            <div className="grid g2">
              <input className="input" placeholder="Username" value={c.basic_auth?.username || ''} onChange={(e) => set({ basic_auth: { ...c.basic_auth, username: e.target.value } })} />
              <input className="input" type="password" placeholder="Password" value={c.basic_auth?.password || ''} onChange={(e) => set({ basic_auth: { ...c.basic_auth, password: e.target.value } })} />
            </div>
          )}
          {auth === 'bearer' && <input className="input mono" type="password" placeholder="Token" value={c.bearer_token || ''} onChange={(e) => set({ bearer_token: e.target.value })} />}
          {(c.basic_auth?.password === SECRET || c.bearer_token === SECRET || Object.values(c.headers || {}).includes(SECRET)) && <Hint>The stored secret is kept unless you type a new one. Only an admin can point a probe at a module with credentials.</Hint>}
        </div>
        <label className="field"><span>Proxy</span>
          <input className="input mono" placeholder="http://user:pass@proxy.example.com:3128" value={c.proxy_url || ''} onChange={(e) => set({ proxy_url: e.target.value })} />
          <Hint>http://, https:// or socks5://. The proxy must be reachable on the internet; it can then reach targets the prober cannot.</Hint>
        </label>
      </div>
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="stack-sm">
          <div className="field"><span>TLS</span></div>
          <Check label="Accept any certificate (self-signed, expired)" checked={c.insecure_skip_verify} onChange={(v) => set({ insecure_skip_verify: v })} />
          <Check label="Fail when the response is not over TLS" checked={c.fail_if_not_ssl} onChange={(v) => set({ fail_if_not_ssl: v, fail_if_ssl: v ? false : c.fail_if_ssl })} />
          <Check label="Fail when the response is over TLS" checked={c.fail_if_ssl} onChange={(v) => set({ fail_if_ssl: v, fail_if_not_ssl: v ? false : c.fail_if_not_ssl })} />
          <input className="input mono" placeholder="SNI server name (optional)" value={c.server_name || ''} onChange={(e) => set({ server_name: e.target.value })} />
        </div>
        <div className="stack-sm">
          <label className="field"><span>Body must match</span>
            <textarea className="input mono" rows={2} style={{ height: 'auto' }} placeholder={'"status":\\s*"ok"'} defaultValue={(c.fail_if_body_not_matches || []).join('\n')} onBlur={(e) => set({ fail_if_body_not_matches: lines(e.target.value) })} />
          </label>
          <label className="field"><span>Body must not match</span>
            <textarea className="input mono" rows={2} style={{ height: 'auto' }} placeholder="maintenance|error" defaultValue={(c.fail_if_body_matches || []).join('\n')} onBlur={(e) => set({ fail_if_body_matches: lines(e.target.value) })} />
          </label>
          <label className="field"><span>Headers must match</span>
            <textarea className="input mono" rows={2} style={{ height: 'auto' }} placeholder="Content-Type: ^application/json" defaultValue={headerChecks}
              onBlur={(e) => set({ fail_if_header_not_matches: Object.entries(parseHeaders(e.target.value)).map(([header, regexp]) => ({ header, regexp })) })} />
            <Hint>Regular expressions (RE2), one per line; the first 1 MB of the body is checked.</Hint>
          </label>
        </div>
      </div>
    </div>
  );
}

function TCPFields({ c, set }) {
  const steps = c.query_response || [];
  const setStep = (i, patch) => set({ query_response: steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="stack-sm">
          <Check label="TLS handshake after connecting (tracks the certificate expiry)" checked={c.tls} onChange={(v) => set({ tls: v })} />
          {c.tls && <Check label="Accept any certificate" checked={c.insecure_skip_verify} onChange={(v) => set({ insecure_skip_verify: v })} />}
          {c.tls && <input className="input mono" placeholder="SNI server name (default: the target host)" value={c.server_name || ''} onChange={(e) => set({ server_name: e.target.value })} />}
        </div>
        <label className="field"><span>Proxy</span>
          <input className="input mono" placeholder="socks5://proxy.example.com:1080" value={c.proxy_url || ''} onChange={(e) => set({ proxy_url: e.target.value })} />
          <Hint>socks5:// or http:// (CONNECT).</Hint>
        </label>
      </div>
      <div className="field"><span>Dialogue</span>
        <Hint>Optional. Each step sends a line, expects a line matching an expression, or both, in order. Example for SMTP: expect ^220, send EHLO probe.example.com, expect ^250.</Hint>
      </div>
      {steps.map((s, i) => (
        <div key={i} className="row" style={{ gap: 8 }}>
          <span className="subtle small num" style={{ width: 18 }}>{i + 1}</span>
          <input className="input mono grow" placeholder="expect (regular expression)" value={s.expect || ''} onChange={(e) => setStep(i, { expect: e.target.value })} />
          <input className="input mono grow" placeholder="then send" value={s.send || ''} onChange={(e) => setStep(i, { send: e.target.value })} />
          <button type="button" className="btn icon sm" title="Remove step" onClick={() => set({ query_response: steps.filter((_, j) => j !== i) })}><X /></button>
        </div>
      ))}
      <div><button type="button" className="btn sm" onClick={() => set({ query_response: [...steps, { expect: '', send: '' }] })}><Plus />Add step</button></div>
    </div>
  );
}

function ICMPFields({ c, set }) {
  return (
    <div className="grid g3" style={{ alignItems: 'end' }}>
      <label className="field"><span>Echo requests per check</span>
        <input className="input" type="number" min={1} max={10} value={c.count || 3} onChange={(e) => set({ count: Number(e.target.value) })} />
      </label>
      <label className="field"><span>Payload bytes</span>
        <input className="input" type="number" min={0} max={1400} placeholder="56" value={c.payload_size || ''} onChange={(e) => set({ payload_size: Number(e.target.value) || undefined })} />
      </label>
      <label className="field"><span>Max packet loss %</span>
        <input className="input" type="number" min={0} max={100} placeholder="any reply is enough" value={c.max_loss_percent ?? ''} onChange={(e) => set({ max_loss_percent: e.target.value === '' ? undefined : Number(e.target.value) })} />
      </label>
    </div>
  );
}

function DNSFields({ c, set }) {
  const valid = c.valid_rcodes || [];
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid g4" style={{ alignItems: 'end' }}>
        <label className="field"><span>Record type</span>
          <select className="input" value={c.query_type || 'A'} onChange={(e) => set({ query_type: e.target.value })}>{QTYPES.map((q) => <option key={q}>{q}</option>)}</select>
        </label>
        <label className="field"><span>DNS server</span>
          <input className="input mono" placeholder="1.1.1.1:53" value={c.server || ''} onChange={(e) => set({ server: e.target.value })} />
        </label>
        <label className="field"><span>Transport</span>
          <select className="input" value={c.transport || 'udp'} onChange={(e) => set({ transport: e.target.value })}><option value="udp">UDP</option><option value="tcp">TCP</option></select>
        </label>
        <Check label="Fail without a record of that type" checked={c.fail_if_no_answer} onChange={(v) => set({ fail_if_no_answer: v })} />
      </div>
      <div className="field"><span>Accepted reply codes</span>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          {RCODES.map((rc) => <Check key={rc} label={rc} checked={valid.length ? valid.includes(rc) : rc === 'NOERROR'}
            onChange={(v) => { const base = valid.length ? valid : ['NOERROR']; set({ valid_rcodes: v ? [...base, rc] : base.filter((x) => x !== rc) }); }} />)}
        </div>
      </div>
      <label className="field"><span>Answers must match</span>
        <textarea className="input mono" rows={2} style={{ height: 'auto' }} placeholder={'IN A 93\\.184\\.'} defaultValue={(c.answer_matches || []).join('\n')} onBlur={(e) => set({ answer_matches: lines(e.target.value) })} />
        <Hint>One expression per line; each must match one answer, written like dig: "example.com. 300 IN A 93.184.215.14".</Hint>
      </label>
    </div>
  );
}

const FIELDS = { http: HTTPFields, tcp: TCPFields, icmp: ICMPFields, dns: DNSFields };

/** Editor of a custom module, with a live test against any target. */
function ModuleEditor({ initial, onSaved, onCancel }) {
  const editing = Boolean(initial.id);
  const [m, setM] = useState(() => ({ ...initial, config: { ...initial.config, [initial.prober]: { ...(initial.config?.[initial.prober] || {}), _ip: initial.config?.ip_protocol || '' } } }));
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
  const [testing, setTesting] = useState(false);
  const [err, setErr] = useState(null);
  const section = m.config[m.prober] || {};
  const setSection = (patch) => { setM({ ...m, config: { ...m.config, [m.prober]: { ...section, ...patch } } }); setTest(null); };
  const setProber = (prober) => setM({ ...m, prober, config: { ...blankModule(prober).config, ...(m.config[prober] ? { [prober]: m.config[prober] } : {}) } });
  const payload = () => {
    const { _ip, ...rest } = section;
    return { name: m.name, description: m.description, prober: m.prober, config: { ip_protocol: _ip || undefined, [m.prober]: rest } };
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const out = editing ? await api.updateProbeModule(m.id, payload()) : await api.createProbeModule(payload());
      onSaved(out);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const runTest = async () => {
    setTesting(true);
    setErr(null);
    setTest(null);
    try {
      setTest(await api.testProbe({ target, module_config: payload(), module_id: editing ? m.id : undefined }));
    } catch (x) { setErr(x); } finally { setTesting(false); }
  };
  const Fields = FIELDS[m.prober];
  return (
    <form className="stack" style={{ gap: 16 }} onSubmit={save}>
      <div className="grid g3" style={{ alignItems: 'end' }}>
        <label className="field"><span>Name</span>
          <input className="input mono" placeholder="api-with-auth" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value.toLowerCase() })} required autoFocus />
        </label>
        <label className="field" style={{ gridColumn: 'span 2' }}><span>Description</span>
          <input className="input" maxLength={300} placeholder="What it checks, for whoever picks it later" value={m.description} onChange={(e) => setM({ ...m, description: e.target.value })} />
        </label>
      </div>
      <div className="field"><span>Prober</span>
        <Segmented value={m.prober} onChange={setProber} options={PROBERS} disabled={() => editing && initial.probes > 0} />
        {editing && initial.probes > 0 && <Hint>Used by {initial.probes} probe{initial.probes > 1 ? 's' : ''}: the prober cannot change.</Hint>}
      </div>
      {m.prober !== 'http' && (
        <label className="field" style={{ maxWidth: 260 }}><span>IP version</span>
          <select className="input" value={section._ip || ''} onChange={(e) => setSection({ _ip: e.target.value })}>
            <option value="">IPv4, then IPv6</option><option value="ip4">IPv4 only</option><option value="ip6">IPv6 only</option>
          </select>
        </label>
      )}
      <Fields key={m.prober} c={section} set={setSection} />
      <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Target size={15} />
          <input className="input mono grow" style={{ minWidth: 260 }} placeholder={`Try it on a target: ${TARGET_HINT[m.prober][0]}`} value={target} onChange={(e) => { setTarget(e.target.value); setTest(null); }} />
          <button type="button" className="btn" disabled={testing || !target.trim()} onClick={runTest}>{testing ? <span className="spinner" /> : <FlaskConical />}Test module</button>
        </div>
        {test && <div style={{ marginTop: 12 }}><ResultView result={test.result} target={test.target} /></div>}
      </div>
      <ErrorText error={err} />
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn primary" disabled={busy || !m.name.trim()}>{busy ? <span className="spinner" /> : <Save />}{editing ? 'Save module' : 'Create module'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Probe modules: the built-in ones and the account's own. */
export default function ProbeModules() {
  const { me } = useMe();
  const list = usePoll(() => api.probeModules(), 30000, []);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  const [err, setErr] = useState(null);
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');
  const mods = list.data || [];
  const builtin = mods.filter((m) => m.builtin);
  const custom = mods.filter((m) => !m.builtin);

  const remove = async (m) => {
    if (!window.confirm(`Delete the module "${m.name}"?`)) return;
    setErr(null);
    try {
      await api.deleteProbeModule(m.id);
      list.reload();
    } catch (x) { setErr(x); }
  };
  const row = (m) => (
    <tr key={m.name}>
      <td className="first">
        <div className="stack-sm" style={{ gap: 2 }}>
          <span className="row" style={{ gap: 8 }}><span className="mono strong">{m.name}</span><span className="tag">{PROBER_LABEL[m.prober]}</span></span>
          {m.description && <span className="subtle small">{m.description}</span>}
        </div>
      </td>
      <td className="small">{moduleSummary(m)}</td>
      <td className="right num">{m.probes ? <Link to="/probes">{m.probes}</Link> : <span className="subtle">0</span>}</td>
      <td className="right last">
        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
          <button className="btn sm" disabled={ro} title={roReason || 'Start a custom module from this one'} onClick={() => { setNotice(null); setForm(blankModule(m.prober, m)); }}><Copy />Duplicate</button>
          {!m.builtin && <button className="btn sm icon" disabled={ro} title="Edit" onClick={() => { setNotice(null); setForm(m); }}><Pencil /></button>}
          {!m.builtin && <button className="btn sm icon danger" disabled={ro || m.probes > 0} title={m.probes > 0 ? 'Used by probes' : 'Delete'} onClick={() => remove(m)}><Trash2 /></button>}
        </div>
      </td>
    </tr>
  );
  const table = (rows) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th className="first">Module</th><th>Checks</th><th className="right">Probes</th><th className="right last">Actions</th></tr></thead>
        <tbody>{rows.map(row)}</tbody>
      </table>
    </div>
  );

  return (
    <Page crumbs={[['Synthetics'], ['Probe modules']]} actions={<Link className="btn" to="/probes"><Target />Probes</Link>}>
      <PageHeader title="Probe modules" subtitle="A module says how a target is checked: the prober and its options, like a blackbox_exporter module. Start from a built-in one and change what you need: method, headers, authentication, proxy, TLS, expected status, body or DNS answer."
        actions={<button className="btn primary" disabled={ro} title={roReason || undefined} onClick={() => { setNotice(null); setForm(blankModule('http')); }}><Plus />New module</button>} />
      <ErrorText error={list.error || err} />
      {notice && <div style={{ marginBottom: 16 }}><Banner kind="ok">{notice}</Banner></div>}
      {form && (
        <Card title={form.id ? `Edit ${form.name}` : 'New module'} style={{ marginBottom: 16 }}>
          <ModuleEditor key={form.id || form.name || 'new'} initial={form} onCancel={() => setForm(null)}
            onSaved={(m) => { setForm(null); setNotice(`Module "${m.name}" saved. Probes using it pick the change up within a minute.`); list.reload(); }} />
        </Card>
      )}
      {list.loading && !list.data ? <Loading rows={6} /> : (
        <>
          <Card tight title={`Your modules (${custom.length})`} style={{ marginBottom: 16 }}>
            {custom.length === 0
              ? <Empty icon={Shapes} title="No custom modules yet">Duplicate a built-in module below to check with a proxy, credentials, a POST body, a TCP dialogue or a specific DNS answer.</Empty>
              : table(custom)}
          </Card>
          <Card tight title={`Built-in modules (${builtin.length})`}>{table(builtin)}</Card>
        </>
      )}
    </Page>
  );
}
