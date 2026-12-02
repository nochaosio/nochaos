import { useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { AuthFrame } from './Auth.jsx';
import { date } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { can } from '../lib/roles.js';
import { accountReadOnly, label } from '../lib/extensions.js';

/** The QR code as an image: the SVG comes from the API, drawn as data, never as markup. */
export function qrSrc(svg) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** The recovery codes as a text file to keep. */
export function recoveryText(codes, who) {
  return [
    `nochaos recovery codes${who ? ` for ${who}` : ''}`,
    'Each code signs you in once when you cannot use your authenticator app.',
    '',
    ...codes,
    '',
  ].join('\n');
}

function RecoveryCodes({ codes, who, onDone }) {
  const [saved, setSaved] = useState(false);
  const download = () => {
    const url = URL.createObjectURL(new Blob([recoveryText(codes, who)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nochaos-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="stack">
      <Banner kind="warn">Save these recovery codes now: they are shown only once. Each one signs you in once if you lose your phone.</Banner>
      <CodeBlock>{codes.join('\n')}</CodeBlock>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={download}>Download as a text file</button>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I saved my recovery codes</label>
      </div>
      <button type="button" className="btn primary" disabled={!saved} onClick={onDone}>Done</button>
    </div>
  );
}

/**
 * Turning two-factor on: the password, then the QR code (or the key typed by
 * hand), then a code that proves the app works, then the recovery codes.
 */
export function MfaSetup({ who, onDone }) {
  const [step, setStep] = useState('password');
  const [password, setPassword] = useState('');
  const [enrol, setEnrol] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = (fn) => async (e) => {
    e?.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (x) {
      setError(x);
    } finally {
      setBusy(false);
    }
  };
  if (codes) return <RecoveryCodes codes={codes} who={who} onDone={onDone} />;
  if (step === 'password') {
    return (
      <form className="stack" onSubmit={run(async () => {
        setEnrol(await api.mfaEnrol(password));
        setPassword('');
        setStep('scan');
      })}>
        <p className="muted">You will need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Aegis. Confirm your password to start.</p>
        <label className="field"><span>Password</span><input className="input" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <ErrorText error={error} />
        <button className="btn primary" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Continue'}</button>
      </form>
    );
  }
  return (
    <form className="stack" onSubmit={run(async () => {
      const res = await api.mfaConfirm(code);
      setCodes(res.recovery_codes);
    })}>
      <p className="muted">Scan this QR code with the authenticator app, then type the 6-digit code it shows.</p>
      <img src={qrSrc(enrol.qr_svg)} alt="QR code to add nochaos to your authenticator app" width={200} height={200} style={{ imageRendering: 'pixelated', background: '#fff', borderRadius: 6 }} />
      <details>
        <summary className="small">Cannot scan? Type the key instead</summary>
        <div className="stack-sm" style={{ marginTop: 8 }}>
          <span className="small muted">Key (time-based, 6 digits, every 30 seconds)</span>
          <CodeBlock>{enrol.secret}</CodeBlock>
          <span className="small muted">Set-up link</span>
          <CodeBlock>{enrol.otpauth_uri}</CodeBlock>
        </div>
      </details>
      <label className="field"><span>Code from the app</span><input className="input" required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} /></label>
      <ErrorText error={error} />
      <button className="btn primary" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Turn on two-factor authentication'}</button>
    </form>
  );
}

/** Password plus a current code (or a recovery code): turning off, new recovery codes. */
function ProveForm({ label, danger, onSubmit, onCancel }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSubmit(recovery ? { password, recovery_code: code } : { password, code });
    } catch (x) {
      setError(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <label className="field"><span>Password</span><input className="input" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="field">
        <span>{recovery ? 'Recovery code' : 'Code from the app'}</span>
        <input className="input" required autoComplete={recovery ? 'off' : 'one-time-code'} inputMode={recovery ? 'text' : 'numeric'} value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <button type="button" className="auth-switch small" style={{ background: 'none', border: 0, color: 'var(--brand)', cursor: 'pointer', padding: 0, textAlign: 'left' }}
        onClick={() => { setRecovery(!recovery); setCode(''); }}>{recovery ? 'Use the authenticator app' : 'Use a recovery code'}</button>
      <ErrorText error={error} />
      <div className="row" style={{ gap: 8 }}>
        <button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy} type="submit">{busy ? <span className="spinner" /> : label}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function AccountPolicy({ me, mfaOn }) {
  const owner = can(me, 'owner');
  const sec = useAsync(() => api.accountSecurity(), []);
  const [error, setError] = useState(null);
  if (label('hidden', false, me, 'account-policy')) return null;
  const set = async (on) => {
    setError(null);
    try {
      await api.setAccountSecurity({ require_mfa: on });
      sec.reload();
    } catch (x) {
      setError(x);
    }
  };
  const without = sec.data?.members_without_mfa || [];
  return (
    <Card title="Account policy" hint="who must use two-factor authentication">
      {sec.loading && !sec.data ? <Loading rows={2} /> : (
        <div className="stack">
          <p>{sec.data?.require_mfa
            ? 'Every member of this account must use two-factor authentication. Members without it are sent to set it up after they sign in.'
            : 'Members choose whether to use two-factor authentication.'}</p>
          {without.length > 0 && <p className="muted small">Without two-factor authentication: {without.join(', ')}.</p>}
          {owner && (sec.data?.require_mfa
            ? <button type="button" className="btn" onClick={() => set(false)}>Stop requiring two-factor authentication</button>
            : <button type="button" className="btn primary" disabled={!mfaOn} title={mfaOn ? undefined : 'Turn it on for your own user first'} onClick={() => set(true)}>Require two-factor authentication for every member</button>)}
          {owner && !mfaOn && !sec.data?.require_mfa && <span className="subtle small">Turn on two-factor authentication for your own user first.</span>}
          {!owner && <span className="subtle small">Only the owner of the account changes this.</span>}
          <ErrorText error={sec.error || error} />
        </div>
      )}
    </Card>
  );
}

/** Settings, Security: the user's second factor and the account policy. */
export default function Security() {
  const { me, refresh } = useMe();
  const shared = accountReadOnly(me);
  const status = useAsync(() => (shared ? Promise.resolve(null) : api.mfaStatus()), [shared]);
  const [mode, setMode] = useState(null);
  const [codes, setCodes] = useState(null);
  const [note, setNote] = useState('');
  const s = status.data;
  const done = async (msg) => {
    setMode(null);
    setNote(msg);
    status.reload();
    await refresh();
  };
  return (
    <Page crumbs={[['Settings'], ['Security']]}>
      <PageHeader title="Security" subtitle="Protect your user with a second factor: a 6-digit code from an authenticator app on top of the password." />
      {shared ? <Banner>{shared}</Banner> : (
        <div className="grid g3" style={{ alignItems: 'start' }}>
          <div className="span2 stack">
            {note && <Banner kind="ok">{note}</Banner>}
            <Card title="Two-factor authentication" hint={s?.enabled ? `on since ${date(s.enabled_at)}` : 'off'}>
              {status.loading && !s ? <Loading rows={2} /> : <ErrorText error={status.error} />}
              {s && s.configured === false && !s.enabled && <Banner kind="warn">Two-factor authentication is not available on this platform yet.</Banner>}
              {s && !s.enabled && s.configured !== false && (mode === 'setup'
                ? <MfaSetup who={me.user.email} onDone={() => done('Two-factor authentication is on. Other sessions of your user were signed out.')} />
                : (
                  <div className="stack">
                    <p>Two-factor authentication is off. Anyone with your password can sign in.</p>
                    <button type="button" className="btn primary" onClick={() => { setNote(''); setMode('setup'); }}>Turn on two-factor authentication</button>
                  </div>
                ))}
              {s?.enabled && !mode && !codes && (
                <div className="stack">
                  <p>Signing in asks for a code from your authenticator app. {s.recovery_codes_left} of 10 recovery codes left.</p>
                  {s.recovery_codes_left <= 3 && <Banner kind="warn">Few recovery codes left: create new ones.</Banner>}
                  {s.required_by?.length > 0 && <p className="muted small">Required by {s.required_by.join(', ')}: it cannot be turned off while any account requires it.</p>}
                  <div className="row" style={{ gap: 8 }}>
                    <button type="button" className="btn" onClick={() => { setNote(''); setMode('codes'); }}>New recovery codes</button>
                    {!(s.required_by?.length > 0) && <button type="button" className="btn danger" onClick={() => { setNote(''); setMode('disable'); }}>Turn off</button>}
                  </div>
                </div>
              )}
              {s?.enabled && mode === 'codes' && (
                <ProveForm label="Create new recovery codes" onCancel={() => setMode(null)} onSubmit={async (b) => {
                  const res = await api.mfaRecoveryCodes(b);
                  setMode(null);
                  setCodes(res.recovery_codes);
                }} />
              )}
              {s?.enabled && mode === 'disable' && (
                <ProveForm label="Turn off two-factor authentication" danger onCancel={() => setMode(null)} onSubmit={async (b) => {
                  await api.mfaDisable(b);
                  await done('Two-factor authentication is off. Other sessions of your user were signed out.');
                }} />
              )}
              {codes && <RecoveryCodes codes={codes} who={me.user.email} onDone={() => { setCodes(null); status.reload(); }} />}
            </Card>
          </div>
          <div className="stack">
            <AccountPolicy me={me} mfaOn={!!s?.enabled} />
          </div>
        </div>
      )}
    </Page>
  );
}

/**
 * Full-screen set-up for a member of an account that requires two-factor
 * authentication: nothing else of the portal answers until it is on.
 */
export function MfaRequired({ me, refresh }) {
  const org = me.tenant?.org_name || 'This account';
  return (
    <AuthFrame>
      <div className="auth-card">
        <div>
          <h2>Turn on two-factor authentication</h2>
          <p className="muted" style={{ marginTop: 6 }}>{`${org} requires two-factor authentication for every member. Set it up to continue.`}</p>
        </div>
        <MfaSetup who={me.user?.email} onDone={refresh} />
        <button type="button" className="btn block" onClick={async () => { await api.logout().catch(() => {}); window.location.assign('/login'); }}>Sign out</button>
      </div>
    </AuthFrame>
  );
}
