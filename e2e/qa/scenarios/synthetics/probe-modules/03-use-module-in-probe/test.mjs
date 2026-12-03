// Synthetics > Probe modules, scenario 03: a custom module shows up in the probe form,
// the probe passes with it, the module list counts the usage and does not allow deleting it.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { apiModule, cleanupProbe, findModule, findProbe, OK_URL, rowButton, waitProbe } from '../../_data.mjs';

const mod = name('spa'); const probe = name('com-modulo');
await scenario(import.meta.url, {
  title: 'Synthetics > Probe modules: use a custom module in a probe',
  objetivo: 'The module created becomes an option in the probe form ("(custom)"); the probe runs with it, the modules page shows how many probes use it and prevents deleting a module in use.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on', 'Module `qa-s-<RUN>-spa` created through the API (body must contain `<title>nochaos</title>`)'],
  passos: ['Open Synthetics > Probes and click "New probe"', 'Choose `qa-s-<RUN>-spa (custom)` in Module', 'Fill in Name and Target, uncheck the alert, create', 'Wait for the 1st check', 'Open the detail (Module card)', 'Open Probe modules and look at the module row'],
  entrada: `- module: HTTP GET, fail_if_body_not_matches \`<title>nochaos</title>\`, description "nochaos site"\n- probe: \`qa-s-<RUN>-com-modulo\` -> \`${OK_URL}\`, 1 min`,
  esperado: ['"(custom)" option in the HTTP group, with the description below it', 'API: probe with module = the custom one; 1st check successful', 'Detail: Module card with the name and the "custom" tag', 'Probe modules: Probes column = 1 (link) and Delete disabled with "Used by probes"'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  await apiModule(f, c, { name: mod, description: 'nochaos site', prober: 'http', config: { http: { method: 'GET', fail_if_body_not_matches: ['<title>nochaos</title>'] } } });
  const t = await f.desk('/probes');
  await t.click('New probe', { within: '#main' });
  const opt = await t.page.evaluate((n) => { const o = [...document.querySelectorAll('#main form select option')].find((x) => x.value === n); return o ? { text: o.textContent, group: o.parentElement.label } : null; }, mod);
  f.ui('"(custom)" option in the HTTP group', opt?.text === `${mod} (custom)` && opt?.group === 'HTTP', JSON.stringify(opt));
  await t.select('Module', mod);
  await t.see('nochaos site', { label: 'module description shows up below the selector' });
  await t.type('e.g. Checkout API', probe, { label: 'type the name' });
  await t.type('https://api.example.com/health', OK_URL, { label: 'type the target' });
  await t.click('Alert me after', { within: '#main form', label: 'uncheck the alert' });
  await t.click('Create probe', { within: '#main form' });
  await t.see(`"${probe}" saved`);
  const p0 = await findProbe(c, probe);
  if (p0?.id) cleanupProbe(f, c, p0.id);
  f.check('API: probe with the custom module', p0?.module === mod, p0?.module);
  const p = await waitProbe(c, probe, (x) => x.last_run_at);
  f.check('1st check with the custom module: success', p?.last_success === true, `${p?.last_success} ${p?.last_error || ''}`);
  await t.open(`/probes/${p0?.id}`);
  await t.see([mod, 'custom', 'nochaos site'], { label: 'Module card: name, custom tag and description' });
  await t.shot('cartao-modulo', { text: 'nochaos site', container: 'section' }, 'Module card in the probe detail');
  await t.open('/probe-modules');
  await t.see(mod);
  const cnt = await t.page.evaluate((n) => { const r = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(n)); const td = r?.children[2]; return td ? { text: td.innerText.trim(), link: !!td.querySelector('a') } : null; }, mod);
  f.ui('Probes column = 1, as a link', cnt?.text === '1' && cnt?.link, JSON.stringify(cnt));
  const del = await rowButton(t.page, mod, 'Used by probes');
  f.ui('Delete disabled with "Used by probes"', del.exists && del.disabled, JSON.stringify(del));
  const m = await findModule(c, mod);
  const r = await c.del(`/api/probe-modules/${m?.id}`);
  f.check('the API also refuses to delete the module in use (400)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  await t.shot('modulo-em-uso', { text: 'Your modules', container: 'section' }, 'Module in use: 1 probe, Delete disabled');
  t.clean();
});
