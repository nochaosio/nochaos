// Settings > Data privacy, scenario 04: the page refuses an invalid regex, a pattern that matches empty text and protected attributes; an unsaved change does not apply.
import { scenario } from '../../../lib/scenario.mjs';
import { buttonState } from '../../_data.mjs';
import { rule, RUN } from '../_priv.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Data privacy: field validation and unsaved change',
  objetivo: 'Typos in a privacy policy are costly: the page has to explain an invalid regex, a pattern that wipes everything and attributes the platform requires, and nothing may apply without "Save changes".',
  pre: ['Account `e2e-tests`'],
  passos: ['Type `qa_s_<RUN>` and the pattern `(a`', 'Change the pattern to `x*`', 'Type `service.name` in "attribute key"', 'Type `a$b`', 'Add a valid pattern and reload without saving', 'API: `POST /api/privacy/test` with the pattern `(a`'],
  entrada: '- Patterns `(a`, `x*`, `QAS<RUN>-[0-9]{4}`; attributes `service.name`, `a$b`',
  esperado: ['"Invalid regular expression." and "Add pattern" disabled', '"The pattern must not match empty text."', '"service.name is required by the platform." and Add disabled', '"Use letters, digits and . _ - / only."', 'Warning "You have unsaved changes."; after reloading the rule does not exist (page and API)', 'API 400'],
}, async (f) => {
  const c = await f.signIn();
  const t = await f.desk('/privacy');
  await t.type('rule_name', rule);
  await t.type('Regular expression', '(a');
  await t.see('Invalid regular expression.');
  f.ui('"Add pattern" disabled with an invalid regex', (await buttonState(t.page, 'Add pattern'))?.disabled === true);
  await t.type('Regular expression', 'x*');
  await t.see('The pattern must not match empty text.');
  await t.type('attribute key', 'service.name');
  await t.see('service.name is required by the platform.');
  f.ui('attribute Add disabled', (await t.page.evaluate(() => [...document.querySelectorAll('#main button')].find((b) => b.innerText.trim() === 'Add')?.disabled)) === true);
  await t.type('attribute key', 'a$b');
  await t.see('Use letters, digits and . _ - / only.');
  await t.shot('validacao', { text: 'Sensitive data detectors' }, 'Validation messages');
  await t.type('attribute key', '');
  await t.type('Regular expression', `QAS${RUN}-[0-9]{4}`);
  await t.click('Add pattern', { within: '#main' });
  await t.see('You have unsaved changes.');
  await t.open('/privacy');
  await t.notSee(rule, { label: 'without saving, the rule disappears on reload' });
  f.check('API without the unsaved rule', !(await c.get('/api/privacy')).json.rules.some((x) => x.name === rule));
  f.uxc('warns before leaving with unsaved changes', false, 'reloading discards the rule with no beforeunload/confirm (Privacy.jsx only shows the banner)');
  const r = await c.post('/api/privacy/test', { policy: { rules: [{ name: 'qa_s_bad', detector: 'custom', pattern: '(a', action: 'mask', enabled: true }], drop_keys: [] }, text: 'x' });
  f.check('API refuses an invalid regex (400)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  t.clean();
});
