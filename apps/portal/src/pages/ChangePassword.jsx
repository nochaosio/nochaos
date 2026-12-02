import { useState } from 'react';
import { api } from '../api.js';
import { AuthFrame } from './Auth.jsx';

/**
 * Full-screen password change for the default admin (admin / admin) at its
 * first sign-in: nothing else of the portal answers until it is done (the
 * API refuses every other call with password_change_required).
 */
export default function ChangePassword({ me, refresh }) {
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (form.next !== form.again) {
      setError(new Error('The two new passwords are not the same'));
      return;
    }
    setBusy(true);
    try {
      await api.changePassword({ current_password: form.current, new_password: form.next });
      await refresh();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <AuthFrame>
      <form className="auth-card" onSubmit={submit} aria-label="Choose a new password">
        <div>
          <h2>Choose a new password</h2>
          <p className="muted" style={{ marginTop: 6 }}>
            {`You signed in as ${me.user?.username || 'admin'} with the default password. Choose your own before you continue: the default one stops working.`}
          </p>
        </div>
        <label className="field"><span>Current password</span><input className="input" type="password" required autoComplete="current-password" value={form.current} onChange={set('current')} /></label>
        <label className="field"><span>New password</span><input className="input" type="password" required minLength={10} autoComplete="new-password" value={form.next} onChange={set('next')} /><span className="subtle small" style={{ fontWeight: 400 }}>At least 10 characters</span></label>
        <label className="field"><span>New password again</span><input className="input" type="password" required minLength={10} autoComplete="new-password" value={form.again} onChange={set('again')} /></label>
        {error && <div className="form-error">{error.message}</div>}
        <button className="btn primary block" disabled={busy} type="submit">{busy ? <span className="spinner" /> : 'Save and continue'}</button>
        <button type="button" className="btn block" onClick={async () => { await api.logout().catch(() => {}); window.location.assign('/login'); }}>Sign out</button>
      </form>
    </AuthFrame>
  );
}
