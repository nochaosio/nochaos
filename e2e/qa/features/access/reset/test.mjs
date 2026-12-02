// Access > Forgot password / reset password.
import { CFG, Client, sleep } from '../../../../lib/oop.mjs';
import { Feature, open, clickText } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Access > Forgot password and reset',
  objetivo: 'Verify the reset request (does not reveal whether the email exists), the form (loading state, message, button, back link) and the `/reset` screen with an invalid token.',
  pre: ['No session'],
  passos: ['API: `POST /api/auth/forgot` with an unknown email and with the account email', 'Screen: `/login` -> "Forgot password?" -> type the email -> "Send reset link"', 'Watch the loading state, the message, the button after success and the back link', '`/reset?token=invalido` with a 10+ character password; short password'],
  entrada: '- `nobody-<RUN>@example.com`; `admin@example.com`; token `qa-invalido`; password `NovaSenha-123`',
  esperado: ['same 2xx response for both emails', 'message "If that email has an account..."', 'invalid token: readable error', 'short password blocked by the form'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const anon = new Client('anon');
  const a = await anon.post('/api/auth/forgot', { email: `nobody-${CFG.runId}@example.com` });
  const b = await anon.post('/api/auth/forgot', { email: 'admin@example.com' });
  f.check('same response for unknown and existing email', a.status === b.status && [200, 202, 204].includes(a.status), `${a.status} / ${b.status}`);
  await f.browser(null);
  const page = await open(f, '/login');
  await clickText(page, 'Forgot password?');
  const inp = await page.$('form.auth-card input[type=email], form.auth-card input');
  await inp?.type(`nobody-${CFG.runId}@example.com`);
  let sawSpinner = false;
  const poll = setInterval(async () => { sawSpinner ||= await page.evaluate(() => !!document.querySelector('form.auth-card .spinner')).catch(() => false); }, 30);
  await page.evaluate(() => document.querySelector('form.auth-card button[type=submit]')?.click());
  await sleep(2500); clearInterval(poll);
  const txt = await page.evaluate(() => document.querySelector('form.auth-card')?.innerText || '');
  f.ui('sent message', /reset link is on its way/i.test(txt), txt.replace(/\s+/g, ' ').slice(0, 140));
  f.uxc('loading state visible while sending', sawSpinner);
  const btnEnabled = await page.evaluate(() => !document.querySelector('form.auth-card button[type=submit]')?.disabled);
  f.uxc('button disabled after success', !btnEnabled, btnEnabled ? 'still enabled (easy to resend)' : 'disabled');
  const back = /back|sign in|voltar/i.test(txt);
  f.uxc('link back to the login page', back);
  if (btnEnabled || !back) f.bug({ sev: 'low', title: 'Forgot password: button enabled after success and/or no back link', known: 'production-readiness (reset screen)', detail: `button enabled: ${btnEnabled}; back link: ${back}; spinner seen: ${sawSpinner}` });
  await f.crop(page, 'forgot-sent', { selector: 'form.auth-card' }, 'Reset request sent');
  const p2 = await open(f, '/reset?token=qa-invalido');
  const pw = await p2.$('input[type=password]');
  await pw?.type('NovaSenha-123');
  await p2.evaluate(() => document.querySelector('form.auth-card button[type=submit]')?.click());
  await sleep(2000);
  const e = await p2.evaluate(() => document.querySelector('.form-error')?.innerText || '');
  f.ui('invalid token: readable error', !!e, e);
  await f.crop(p2, 'reset-invalid-token', { selector: 'form.auth-card' }, 'Reset with an invalid token');
  await pw?.focus(); await p2.keyboard.down('Control'); await p2.keyboard.press('a'); await p2.keyboard.up('Control'); await p2.keyboard.press('Backspace'); await pw?.type('curta');
  const valid = await p2.evaluate(() => { const i = document.querySelector('input[type=password]'); return { ok: i?.checkValidity(), len: i?.value.length }; });
  f.ui('short password blocked (minLength 10)', valid.ok === false, `value with ${valid.len} characters, valid: ${valid.ok}`);
  await f.screen('/reset?token=qa-invalido', { label: 'Reset', expect: [/Choose a new password/i], allowFailed: [/401 GET \/api\/me/], allowErrors: [/status of 401/], crops: [] });
  f.info('not run', 'clicking the link in the email: email does not leave the cluster (B7)');
});
