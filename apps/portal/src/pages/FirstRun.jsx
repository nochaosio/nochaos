import { useState } from 'react';
import { api } from '../api.js';
import { AuthFrame } from './Auth.jsx';

/**
 * The community edition's first run: while the installation has no
 * organization, the portal asks for it and for its first admin. Once done,
 * people join by invitation from that admin (there is no sign-up).
 */
export default function FirstRun({ onDone }) {
  const [form, setForm] = useState({ organization: '', email: '', username: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.setupCreate(form);
      // The first API key goes to the setup guide, shown once.
      try { if (res?.token) sessionStorage.setItem('oop-first-key', res.token); } catch { /* private mode */ }
      await onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame>
      <form className="auth-card" onSubmit={submit} aria-label="Create the admin">
        <div>
          <h2>Create the admin</h2>
          <p className="muted" style={{ marginTop: 6 }}>
            This installation has no organization yet. Name it and create its first admin: afterwards the admin invites everyone else.
          </p>
        </div>
        <label className="field"><span>Organization</span><input className="input" required minLength={2} maxLength={80} autoComplete="organization" value={form.organization} onChange={set('organization')} /></label>
        <label className="field"><span>Email</span><input className="input" type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></label>
        <label className="field"><span>Username</span><input className="input" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,31}" autoComplete="username" value={form.username} onChange={set('username')} /></label>
        <label className="field"><span>Password</span><input className="input" type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={set('password')} /><span className="subtle small" style={{ fontWeight: 400 }}>At least 10 characters</span></label>
        {error && <div className="form-error">{error.message}</div>}
        <button className="btn primary block" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Create the organization and admin'}</button>
      </form>
    </AuthFrame>
  );
}
