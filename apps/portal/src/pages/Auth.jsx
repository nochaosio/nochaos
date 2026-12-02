import { Suspense, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { PixelField, Wordmark } from '../components/Pixel.jsx';
import { accountReadOnly, extAuth } from '../lib/extensions.js';

function Aside() {
  return (
    <aside className="auth-aside">
      <PixelField cols={56} rows={40} seed={11} density={0.07} />
      <div className="auth-brand">
        <Wordmark title="nochaos" rise className="auth-wordmark" />
        <div className="auth-tagline">Low-cost OpenTelemetry-native observability</div>
      </div>
      <div>
        <h1>Observability for every service, without the lock-in.</h1>
        <p className="lead">Instrument with OpenTelemetry and get RED metrics, distributed tracing and log search in minutes.</p>
      </div>
      <Footer />
    </aside>
  );
}

function Footer({ className = '' }) {
  return (
    <div className={`auth-foot ${className}`}>
      nochaos inspired by{' '}
      <a href="https://omarchy.org" target="_blank" rel="noreferrer">omarchy</a>
    </div>
  );
}

function Shell({ children }) {
  return (
    <div className="auth">
      <Aside />
      <main className="auth-main">
        {children}
        {/* The aside (and its footer) is hidden on narrow screens. */}
        <Footer className="auth-foot-narrow" />
      </main>
    </div>
  );
}

/** The sign-in layout (brand aside and a card) for screens outside the portal. */
export function AuthFrame({ children }) {
  return <Shell>{children}</Shell>;
}

export default function Auth({ onAuthed, site }) {
  // The community edition joins people by invitation. A build may add a
  // sign-up (lib/extensions.js auth), shown when the API says it is open.
  const { SignUp, LoginExtras } = extAuth;
  const signupOpen = !!site?.signup && !!SignUp;
  const [mode, setMode] = useState(() => (signupOpen && new URLSearchParams(window.location.search).get('signup') ? 'signup' : 'login'));
  const [form, setForm] = useState({ email: '', password: '', login: '' });
  const [error, setError] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const [intro, setIntro] = useState(() =>
    !new URLSearchParams(window.location.search).has('signup') &&
    window.matchMedia('(max-width: 1024px)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (!intro) return;
    const timer = setTimeout(() => setIntro(false), 2800);
    const media = window.matchMedia('(max-width: 1024px)');
    const resize = () => { if (!media.matches) setIntro(false); };
    media.addEventListener('change', resize);
    return () => { clearTimeout(timer); media.removeEventListener('change', resize); };
  }, [intro]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const [mfa, setMfa] = useState(null);
  const afterLogin = async () => {
    await onAuthed();
    const next = new URLSearchParams(window.location.search).get('next') || '/';
    // Only same-site paths: never redirect to another origin.
    navigate(next.startsWith('/') && !next.startsWith('//') ? next : '/');
  };
  const switchTo = (m) => { setMode(m); setError(null); setNote(''); };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setNote('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ login: form.login, password: form.password });
        // Two-factor on: the password opened only the second step.
        if (res?.mfa_required) {
          setMfa({ token: res.mfa_token });
          return;
        }
        await afterLogin();
      } else {
        await api.forgot(form.email);
        setNote('If that email has an account, a reset link is on its way.');
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (intro) {
    // A tap anywhere skips it; otherwise the timer above reveals the form.
    return <main className="auth-intro" aria-label="Welcome to nochaos" onClick={() => setIntro(false)}>
      <PixelField cols={32} rows={48} seed={11} density={0.07} />
      <div className="auth-intro-brand"><Wordmark title="nochaos" rise /></div>
    </main>;
  }

  if (mfa) {
    return (
      <Shell>
        <MfaStep token={mfa.token} onDone={afterLogin} onRestart={() => { setMfa(null); setForm({ ...form, password: '' }); }} />
      </Shell>
    );
  }

  if (mode === 'signup') {
    return (
      <Suspense fallback={<Shell><span className="spinner" /></Shell>}>
        <SignUp site={site} onAuthed={onAuthed} onSignIn={() => switchTo('login')} Frame={Shell} />
      </Suspense>
    );
  }

  const titles = {
    login: ['Sign in', 'Welcome back'],
    forgot: ['Reset password', 'We will email you a reset link'],
  };
  return (
    <Shell>
      <form className="auth-card" onSubmit={submit}>
        <div>
          <h2>{titles[mode][0]}</h2>
          <p className="muted" style={{ marginTop: 6 }}>{titles[mode][1]}</p>
        </div>
        {mode === 'login' && (
          <>
            <label className="field"><span>Email or username</span><input className="input" required autoComplete="username" value={form.login} onChange={set('login')} /></label>
            <label className="field">
              <span className="row-between">Password<button type="button" className="auth-switch" style={{ background: 'none', border: 0, color: 'var(--brand)', cursor: 'pointer', font: '500 12px var(--font)', padding: 0 }} onClick={() => switchTo('forgot')}>Forgot password?</button></span>
              <input className="input" type="password" required autoComplete="current-password" value={form.password} onChange={set('password')} />
            </label>
          </>
        )}
        {mode === 'forgot' && (
          <label className="field"><span>Email</span><input className="input" type="email" required value={form.email} onChange={set('email')} /></label>
        )}
        {error && <div className="form-error">{error.message}</div>}
        {note && <div className="form-ok">{note}</div>}
        <button className="btn primary block" disabled={busy} type="submit">
          {busy ? <span className="spinner" /> : { login: 'Sign in', forgot: 'Send reset link' }[mode]}
        </button>
        {signupOpen && LoginExtras && mode === 'login' && <Suspense fallback={null}><LoginExtras site={site} onAuthed={onAuthed} /></Suspense>}
        <div className="auth-switch">
          {mode === 'login' ? (signupOpen ? <>New to nochaos? <button type="button" onClick={() => switchTo('signup')}>Create an account</button></>
            : <>New here? Ask an admin of this installation for an invitation.</>)
            : <>Remembered it? <button type="button" onClick={() => switchTo('login')}>Sign in</button></>}
        </div>
      </form>
    </Shell>
  );
}

/**
 * Second step of a sign-in with two-factor authentication: the 6-digit code
 * of the authenticator app, or one of the recovery codes.
 */
export function MfaStep({ token, onDone, onRestart }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.loginMfa(recovery ? { mfa_token: token, recovery_code: code } : { mfa_token: token, code });
      if (typeof res?.recovery_codes_left === 'number') {
        setNote(`Recovery code used. ${res.recovery_codes_left} left: create new ones in Settings, Security.`);
        await new Promise((r) => setTimeout(r, 1500));
      }
      await onDone();
    } catch (err) {
      setError(err);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  // An expired or locked sign-in starts again from the password.
  const over = error && (error.status === 429 || /expired/.test(error.message));
  return (
    <form className="auth-card" onSubmit={submit}>
      <div>
        <h2>Two-factor authentication</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          {recovery ? 'Type one of the recovery codes you saved when you turned on two-factor authentication. Each code works once.'
            : 'Type the 6-digit code from your authenticator app.'}
        </p>
      </div>
      <label className="field">
        <span>{recovery ? 'Recovery code' : 'Code'}</span>
        {recovery
          ? <input className="input" required autoFocus autoComplete="off" spellCheck={false} placeholder="xxxx-xxxx-xxxx-xxxx" value={code} onChange={(e) => setCode(e.target.value)} />
          : <input className="input" required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />}
      </label>
      {error && <div className="form-error">{error.status === 401 && !over ? 'This code is not valid. Check the time on your phone and try the current code.' : error.message}</div>}
      {note && <div className="form-ok">{note}</div>}
      {over
        ? <button type="button" className="btn primary block" onClick={onRestart}>Sign in again</button>
        : <button className="btn primary block" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Verify'}</button>}
      <div className="auth-switch">
        <button type="button" onClick={() => { setRecovery(!recovery); setCode(''); setError(null); }}>{recovery ? 'Use the authenticator app' : 'Use a recovery code'}</button>
        {' '}or <button type="button" onClick={onRestart}>start over</button>
      </div>
    </form>
  );
}

/** Accepting an invitation to a company account (link from the e-mail). */
export function Invite({ me, onAuthed }) {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: '', password: '' });
  useEffect(() => { api.invitation(token).then(setInfo).catch(setError); }, [token]);

  const done = async () => { await onAuthed(); navigate('/'); };
  const act = (fn) => async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
      await done();
    } catch (x) {
      setError(x);
    } finally {
      setBusy(false);
    }
  };
  const signedInAs = me && !accountReadOnly(me) ? me.user.email : null;
  return (
    <Shell>
      <form className="auth-card" onSubmit={act(() => api.acceptInvitation({ token, ...form }))}>
        <div>
          <h2>{info ? `Join ${info.org_name}` : 'Invitation'}</h2>
          {info && <p className="muted" style={{ marginTop: 6 }}>{info.invited_by} invited <b>{info.email}</b> as <b>{info.role}</b>.</p>}
        </div>
        {!info && !error && <span className="spinner" />}
        {info && signedInAs && (signedInAs.toLowerCase() === info.email.toLowerCase()
          ? <button type="button" className="btn primary block" disabled={busy} onClick={act(() => api.joinInvitation(token))}>Join {info.org_name}</button>
          : <div className="form-error">You are signed in as {signedInAs}. Sign out and open this link again with {info.email}.</div>)}
        {info && !signedInAs && info.user_exists && (
          <>
            <p className="muted">You already have a nochaos user with this e-mail. Sign in, then open this link again to join.</p>
            <a className="btn primary block" href={`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`}>Sign in</a>
          </>
        )}
        {info && !signedInAs && !info.user_exists && (
          <>
            <label className="field"><span>Username</span><input className="input" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,31}" autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
            <label className="field"><span>Password</span><input className="input" type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /><span className="subtle small" style={{ fontWeight: 400 }}>At least 10 characters</span></label>
            <button className="btn primary block" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Create user and join'}</button>
          </>
        )}
        {error && <div className="form-error">{error.status === 404 ? 'This invitation is invalid, expired or was already used.' : error.message}</div>}
        <a className="auth-switch" href="/">Back to nochaos</a>
      </form>
    </Shell>
  );
}

/** Seconds the "Email verified" message shows before the redirect. */
export const VERIFY_REDIRECT_S = 3;

export function Verify() {
  const [params] = useSearchParams();
  const [state, setState] = useState('idle');
  // After the check: into the platform when this browser is signed in (the
  // setup screen picks up from there), else to the sign-in page (the link
  // was opened on another device).
  const [next, setNext] = useState(null);
  const run = async () => {
    setState('busy');
    try {
      await api.verify(params.get('token') || '');
      setState('ok');
      const signedIn = await api.me().then(() => true, () => false);
      setNext(signedIn ? { to: '/', label: 'nochaos' } : { to: '/login', label: 'sign in' });
    } catch {
      setState('bad');
    }
  };
  useEffect(() => {
    if (!next) return undefined;
    const t = setTimeout(() => window.location.assign(next.to), VERIFY_REDIRECT_S * 1000);
    return () => clearTimeout(t);
  }, [next]);
  return (
    <Shell>
      <div className="auth-card">
        <div><h2>Verify your email</h2><p className="muted" style={{ marginTop: 6 }}>Confirm the address linked to your account.</p></div>
        {state === 'ok' && <div className="form-ok">Email verified.{next && <> Taking you to {next.label}... <a href={next.to}>Go now</a></>}</div>}
        {state === 'bad' && <div className="form-error">This link is invalid or was already used.</div>}
        {state !== 'ok' && <button className="btn primary block" disabled={state === 'busy'} onClick={run}>Confirm email</button>}
        <a className="auth-switch" href="/">Back to nochaos</a>
      </div>
    </Shell>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const [pw, setPw] = useState('');
  const [state, setState] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.reset(params.get('token') || '', pw);
      setState({ ok: true });
    } catch (err) {
      setState({ error: err });
    }
  };
  return (
    <Shell>
      <form className="auth-card" onSubmit={submit}>
        <div><h2>Choose a new password</h2><p className="muted" style={{ marginTop: 6 }}>At least 10 characters.</p></div>
        <label className="field"><span>New password</span><input className="input" type="password" minLength={10} required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        {state?.error && <div className="form-error">{state.error.message}</div>}
        {state?.ok && <div className="form-ok">Password updated. <a href="/login">Sign in</a></div>}
        <button className="btn primary block" type="submit">Update password</button>
      </form>
    </Shell>
  );
}
