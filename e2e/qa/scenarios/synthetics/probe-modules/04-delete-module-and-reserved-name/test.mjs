// Synthetics > Probe modules, scenario 04: delete an unused module (with confirmation) and
// try to create a module with the name of a built-in.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { acceptDialogs, apiModule, clickInRow, findModule } from '../../_data.mjs';

const mod = name('apagar');
await scenario(import.meta.url, {
  title: 'Synthetics > Probe modules: delete a module and reserved name',
  objetivo: 'Modules nobody uses are deleted with confirmation; and the product prevents creating a module with the name of a built-in (http_2xx), explaining why on screen.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on', 'Module `qa-s-<RUN>-apagar` (TCP, no probes) created through the API'],
  passos: ['Open Synthetics > Probe modules', 'Click the trash icon on the module row and confirm', 'Click "New module", name `http_2xx`, "Create module"'],
  entrada: '- module `qa-s-<RUN>-apagar`: TCP prober, TLS\n- reserved name: `http_2xx`',
  esperado: ['Confirmation "Delete the module ..."', 'The row disappears, "Your modules" goes down, API without the module', 'Create `http_2xx`: visible error in the form (400), nothing created'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  await apiModule(f, c, { name: mod, prober: 'tcp', config: { tcp: { tls: true } } });
  const t = await f.desk('/probe-modules');
  const dialogs = acceptDialogs(t.page);
  await t.see(mod);
  const before = await t.page.$eval('#main section h2', (x) => x.textContent).catch(() => '');
  const row = await t.page.evaluate((n) => [...document.querySelectorAll('#main tbody tr')].find((r) => r.innerText.includes(n))?.innerText.replace(/\s+/g, ' '), mod);
  f.ui('module row: TCP, "TLS handshake", 0 probes', /TCP/.test(row || '') && /TLS handshake/.test(row || '') && / 0 /.test(` ${row} `), row);
  await clickInRow(f, t.page, mod, 'Delete', { label: 'click the trash icon on the row' });
  f.ui('asked for confirmation', dialogs.some((m) => m.includes(mod)), dialogs.join(' | '));
  await t.notSee(mod, { label: 'row disappears after confirming' });
  const after = await t.page.$eval('#main section h2', (x) => x.textContent).catch(() => '');
  const n = (s) => Number((s.match(/\((\d+)\)/) || [])[1]);
  f.ui('"Your modules" count goes down by 1', n(after) === n(before) - 1, `${before} -> ${after}`);
  f.check('API: module deleted', !(await findModule(c, mod)));
  await t.click('New module', { within: '#main' });
  await t.type('api-with-auth', 'http_2xx', { label: 'type the name http_2xx' });
  await t.click('Create module', { within: '#main form' });
  await t.see(/reserved|built-in|already exists|in use/i, { label: 'reserved name error visible' });
  const err = await t.page.$eval('#main form .form-error, #main form [role=alert]', (x) => x.innerText).catch(() => '');
  f.info('message', err);
  await t.shot('nome-reservado', { selector: '#main form' }, 'Built-in name refused');
  const dup = ((await c.get('/api/probe-modules')).json || []).filter((m) => m.name === 'http_2xx');
  f.check('API: only the built-in http_2xx exists', dup.length === 1 && dup[0].builtin, `${dup.length}`);
  t.clean('during the scenario (the 400 for the reserved name is expected)');
});
