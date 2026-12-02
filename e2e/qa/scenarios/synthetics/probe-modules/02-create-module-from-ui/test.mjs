// Synthetics > Probe modules, scenario 02: create an HTTP module with a body check,
// testing live a body that does not match (Down) and one that matches (Up) before saving.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { findModule, OK_URL } from '../../_data.mjs';

const mod = name('portal-html');
const BODY = '<div id="root">';
await scenario(import.meta.url, {
  title: 'Synthetics > Probe modules: create a module from the UI',
  objetivo: 'Someone who needs to check more than a 2xx status creates a module with the expression the body must contain and tests it against a real target before saving, like a body assertion in Datadog or Checkly.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on'],
  passos: ['Open Synthetics > Probe modules and click "New module"', 'Fill in Name and Description', 'In "Body must match", type `texto-que-nao-existe-<RUN>`', `In "Try it on a target", type \`${OK_URL}\` and click "Test module"`, `Replace the expression with \`${BODY}\` and test again`, 'Click "Create module"'],
  entrada: `- Name: \`qa-s-<RUN>-portal-html\`; HTTP prober, GET\n- Description: "O portal responde com o HTML da SPA"\n- Body must match: \`${BODY}\``,
  esperado: ['1st test: Down, with an error saying the body did not match', '2nd test: Up, status 200', 'Notice `Module "qa-s-<RUN>-portal-html" saved`', '"Your modules" with the row: "GET, expects 2xx, 1 content check"', 'API: config.http.fail_if_body_not_matches = [`<div id="root">`]'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  f.onCleanup(async () => { const m = await findModule(c, mod); if (m) await c.del(`/api/probe-modules/${m.id}`); });
  const t = await f.desk('/probe-modules');
  await t.click('New module', { within: '#main' });
  await t.see(['New module', 'Body must match']);
  await t.type('api-with-auth', mod, { label: 'type the name' });
  await t.type('What it checks', 'O portal responde com o HTML da SPA', { label: 'type the description' });
  await t.type('"status"', `texto-que-nao-existe-${mod}`, { label: 'type an expression that does not match' });
  await t.press('Tab');
  await t.type('Try it on a target', OK_URL, { label: 'type the test target' });
  await t.click('Test module', { within: '#main form' });
  await t.see('Down', { timeout: 30000, label: '1st test: Down' });
  const e1 = await t.page.$eval('#main form .form-error', (x) => x.innerText).catch(() => '');
  f.ui('1st test: the error mentions the body', /body|match/i.test(e1), e1.slice(0, 160));
  await t.shot('teste-down', { text: 'Test module', container: '.card' }, 'Body that does not match: Down');
  await t.type('"status"', BODY, { label: 'replace with the expression that matches' });
  await t.press('Tab');
  await t.click('Test module', { within: '#main form' });
  await t.see(['Up', '200'], { timeout: 30000, label: '2nd test: Up, status 200' });
  await t.shot('teste-up', { text: 'Test module', container: '.card' }, 'Body that matches: Up');
  await t.click('Create module', { within: '#main form' });
  await t.see(`Module "${mod}" saved`);
  await t.see('Your modules (', { label: '"Your modules" card' });
  const row = await t.page.evaluate((n) => [...document.querySelectorAll('#main tbody tr')].find((r) => r.innerText.includes(n))?.innerText.replace(/\s+/g, ' '), mod);
  f.ui('row: description and "GET, expects 2xx, 1 content check"', /O portal responde/.test(row || '') && /GET, expects 2xx, 1 content check/.test(row || ''), row);
  const m = await findModule(c, mod);
  f.check('API: HTTP module with the body expression', m?.prober === 'http' && JSON.stringify(m?.config?.http?.fail_if_body_not_matches) === JSON.stringify([BODY]), JSON.stringify(m?.config));
  f.check('API: description saved', m?.description === 'O portal responde com o HTML da SPA', m?.description);
  await t.shot('seus-modulos', { text: 'Your modules', container: 'section' }, 'New module in "Your modules"');
  t.clean();
});
