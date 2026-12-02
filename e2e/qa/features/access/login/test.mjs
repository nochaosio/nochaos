// Access > Login: form, wrong password, unknown user, sign out from the menu, expired session.
import { CFG, Client, sleep } from '../../../../lib/oop.mjs';
import { Feature, typeInto, clickText } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Access > Login and logout',
  objetivo: 'Verify login through the form (error for a wrong password, same response for an unknown user), logout from the account menu, and what happens when the session stops being valid while the tab is open.',
  pre: ['Account `e2e-tests` (credentials in .env.local)', 'Browser with no session'],
  passos: ['API: `/api/me` without a session returns 401; login with a wrong password returns 401; unknown user returns 401 with the same message', 'Screen: open `/login`, type an unknown user and a wrong password, "Sign in": visible error (only 3 failures per run: the limit is 10 per IP in 15 min)', 'Type the right password: lands on the Overview', 'Invalidate the session from outside (logout of the same session through the API) and click "Services" in the menu', 'Sign in again and sign out from the account menu ("Sign out")', 'Phone and light theme of `/login`'],
  entrada: '- user `e2e-tests`; wrong password `definitely-wrong`; user `nobody-<RUN>`',
  esperado: ['identical 401 for a wrong password and an unknown user', 'readable error in the form', 'login leads to `/`', 'invalid session leads to the login page (known issue: stays in the app with "not signed in")', 'Sign out leads to `/login`'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const anon = new Client('anon');
  f.check('no session: /api/me 401', (await anon.get('/api/me')).status === 401);
  const bad = await anon.post('/api/auth/login', { login: CFG.login, password: 'definitely-wrong' });
  const nou = await anon.post('/api/auth/login', { login: `nobody-${CFG.runId}`, password: 'x' });
  f.check('wrong password 401', bad.status === 401, bad.json?.error);
  f.check('unknown user: same response', nou.status === 401 && nou.json?.error === bad.json?.error, nou.json?.error);
  const { page, state } = await f.browser(null);
  await f.screen('/login', { label: 'Login', expect: [/Sign in/i], allowFailed: [/401 GET \/api\/me/], allowErrors: [/status of 401/],
    crops: [{ name: 'login-form', selector: 'form.auth-card', caption: 'Login form' }] });
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${CFG.url}/login`, { waitUntil: 'networkidle2' });
  const fillLogin = async (pw, login = CFG.login) => {
    const inputs = await page.$$('form.auth-card input');
    // A triple click does not select all in a password field: clear it with Ctrl+A like a person would.
    for (const [el, v] of [[inputs[0], login], [inputs[1], pw]]) { await el.focus(); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); await el.type(v); }
    await page.evaluate(() => document.querySelector('form.auth-card button[type=submit]')?.click());
    await sleep(2500);
  };
  // Unknown user: each failure counts toward the limit of 10 per IP and per user in 15 min
  // (auth.go:27), shared with the other test tracks; one failure through the screen is enough.
  await fillLogin('definitely-wrong', `nobody-${CFG.runId}`);
  const err = await page.evaluate(() => document.querySelector('.form-error, [role=alert]')?.innerText || '');
  f.ui('wrong credentials: error in the form', !!err && new URL(page.url()).pathname === '/login', err);
  await f.crop(page, 'login-error', { selector: 'form.auth-card' }, 'Wrong password error');
  const t0 = Date.now();
  await fillLogin(CFG.password);
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
  f.ui('login leads to the Overview', new URL(page.url()).pathname === '/', `${new URL(page.url()).pathname} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // Session invalidated from outside: logout with the same cookie.
  const ck = await page.cookies();
  const jar = new Client('same'); for (const x of ck) jar.jar.set(x.name, x.value);
  f.check('logout of the same session from outside', [200, 204].includes((await jar.post('/api/auth/logout')).status));
  state.failed.length = 0;
  await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/services')?.click());
  await sleep(4000);
  const at = new URL(page.url()).pathname;
  const txt = await page.evaluate(() => document.body.innerText.slice(0, 2000));
  const toLogin = at.startsWith('/login');
  f.uxc('expired session leads to the login page', toLogin, `at ${at}; ${/not signed in/i.test(txt) ? 'shows "not signed in"' : ''} ${state.failed.slice(0, 2).join(' | ')}`);
  if (!toLogin) {
    f.bug({ sev: 'medium', title: 'Expired session does not lead to the login page: empty screens with "not signed in"', known: 'production-readiness (api.js:26)', detail: `After invalidating the session and clicking Services, it stayed at ${at} with 401 API calls.` });
    await f.crop(page, 'expired-session', { selector: '#main' , maxHeight: 400 }, 'Screen after the session expired');
  }
  await page.goto(`${CFG.url}/login`, { waitUntil: 'networkidle2' });
  await fillLogin(CFG.password);
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Account menu for/.test(b.getAttribute('aria-label') || ''))?.click());
  await sleep(600);
  const menuText = await page.evaluate(() => document.querySelector('[role=menu]')?.innerText || '');
  f.info('account menu', menuText.replace(/\s+/g, ' ').slice(0, 120));
  if (/@t-[a-z0-9]{8}|t-[a-z0-9]{8}/.test(menuText)) f.bug({ sev: 'low', title: 'Internal tenant id (t-xxxxxxxx) shows in the user menu', known: 'production-readiness "Internal tenant id shows in the menu"', detail: 'Confirmed.' });
  await f.crop(page, 'account-menu', { selector: '[role=menu]' }, 'Account menu');
  await page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].find((b) => /Sign out/.test(b.innerText))?.click());
  await page.waitForFunction(() => location.pathname.startsWith('/login'), { timeout: 15000 }).catch(() => {});
  f.ui('Sign out from the menu leads to /login', new URL(page.url()).pathname.startsWith('/login'));
});
