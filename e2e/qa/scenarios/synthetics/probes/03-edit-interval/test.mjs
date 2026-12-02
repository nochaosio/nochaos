// Synthetics > Probes, scenario 03: edit a probe from the list (interval and labels) and see the
// change in the row, in the detail and in the API.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { apiProbe, clickInRow, findProbe, OK_URL } from '../../_data.mjs';

const probe = name('editar');
const run = probe.replace(/-editar$/, '');
await scenario(import.meta.url, {
  title: 'Synthetics > Probes: edit the interval of a probe',
  objetivo: 'A probe that runs too often (or not often enough) is adjusted without recreating it: Edit on the row opens the filled-in form, the change is saved and shows up in the list, in the detail and in the API, without losing the history.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on', 'Probe `qa-s-<RUN>-editar` created through the API (1 min, no labels)'],
  passos: ['Open Synthetics > Probes and filter by name', 'Click the pencil (Edit) on the row', 'Check the filled-in form', 'Change "Check every" to 5 min and Labels to `team=<RUN>`', 'Click "Save changes"', 'Repeat the edit through the Edit button in the probe detail'],
  entrada: `- probe: \`${OK_URL}\`, \`http_2xx\`, interval 60 s, timeout 10 s\n- edit: interval 300 s, labels \`team=<RUN>\``,
  esperado: ['Form "Edit qa-s-<RUN>-editar" with name, target and "1 min"', 'No alert box (only on creation)', 'Row: "every 5 min"; the `team=<RUN>` filter finds the probe', 'API: interval_s 300, labels {team: <RUN>}', 'Detail: "every 5 min, timeout 10 s" and the label'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  const p = await apiProbe(f, c, { name: probe, target: OK_URL, interval_s: 60 });
  const t = await f.desk('/probes');
  await t.type('Name, target or label', probe);
  await t.see(probe);
  await clickInRow(f, t.page, probe, 'Edit', { label: 'click the pencil (Edit) on the row' });
  await t.see(`Edit ${probe}`);
  const form = await t.page.evaluate(() => { const fm = document.querySelector('#main form'); return fm ? { inputs: [...fm.querySelectorAll('input.input')].map((x) => x.value), every: [...fm.querySelectorAll('select')].map((s) => s.options[s.selectedIndex]?.text), alert: !!fm.querySelector('input[type=checkbox]') } : null; });
  f.ui('form filled in: name, target and 1 min interval', form?.inputs.includes(probe) && form?.inputs.some((v) => v.startsWith('https://nochaos.io')) && form?.every.includes('1 min'), JSON.stringify(form));
  f.ui('editing does not offer the alert box', form && !form.alert);
  await t.select('Check every', '5 min');
  await t.type('team=payments', `team=${run}`, { label: 'type the label' });
  await t.shot('form-edicao', { selector: '#main form' }, 'Edit form filled in');
  await t.click('Save changes', { within: '#main form' });
  await t.notSee(`Edit ${probe}`, { label: 'from the list: the form closes after saving' });
  let a = await findProbe(c, probe);
  const listOk = a?.interval_s === 300 && a?.labels?.team === run;
  f.check('from the list: API with interval_s 300 and the team label', listOk, JSON.stringify({ interval_s: a?.interval_s, labels: a?.labels }));
  if (!listOk) {
    const err = await t.page.$eval('#main form .form-error, #main .form-error', (x) => x.innerText).catch(() => '');
    f.info('error on screen when saving from the list', err);
    await t.shot('erro-edicao-lista', { selector: '#main form' }, 'Save changes from the list: "invalid JSON body"');
    f.bug({ sev: 'high', title: 'Probes: editing from the list always fails with "invalid JSON body"', detail: `The pencil in the list opens ProbeForm with the object from the listing, which carries \`summary\` and \`prober\`; the form sends everything in PUT /api/probes/{id} and the decoder rejects unknown fields (httpkit.ReadJSON with DisallowUnknownFields, decodeProbe in apps/services/internal/api/probes.go:83). Error on screen: "${err}". Reproduce: Probes > pencil of any probe > Save changes. Fix: ProbeForm.body() should send only the editable fields (name, target, module, interval_s, timeout_s, environment, labels, enabled).` });
    await t.click('Cancel', { within: '#main form', exact: true });
  }
  // The same through the probe detail (Edit button in the header).
  await t.clickRow(probe);
  await t.click('Edit', { within: '#main', exact: true, label: 'click "Edit" in the detail' });
  await t.see('Edit probe');
  await t.select('Check every', '5 min');
  await t.type('team=payments', `team=${run}`, { label: 'type the label in the detail' });
  await t.click('Save changes', { within: '#main form' });
  await t.see('Saved. A changed target or module starts a new history.', { label: 'saved notice in the detail' });
  a = await findProbe(c, probe);
  f.check('from the detail: API with interval_s 300 and the team label', a?.interval_s === 300 && a?.labels?.team === run, JSON.stringify({ interval_s: a?.interval_s, labels: a?.labels }));
  f.check('API: same id (edited, not recreated)', a?.id === p.id, `${a?.id} / ${p.id}`);
  const visible = /every 5 min/.test(await t.text());
  f.uxc('detail: target, interval and labels visible without opening anything', visible, visible ? '' : 'they only show up inside the "About <probe>" lightbulb');
  if (!visible) f.bug({ sev: 'medium', title: 'Probe detail: target, module, interval and labels hidden behind the lightbulb', detail: 'ProbeDetail passes the target, the prober, the module, "every N, timeout N s", environment and labels as the `subtitle` of PageHeader, which since the tips change (ui.jsx:79) becomes a <Tip> (lightbulb). On the probe page you cannot see which URL it points to or how often it runs without clicking the lightbulb. This data should stay visible (the subtitle here is not explanatory text).' });
  // Since nochaos #86 the data is in the visible header line (.page-meta), not in the lightbulb.
  const meta = await t.page.$eval('#main .page-meta', (x) => x.innerText.replace(/\s+/g, ' ')).catch(() => '');
  f.ui('detail: header line with target, "every 5 min, timeout 10 s" and the label', /nochaos\.io/.test(meta) && meta.includes('every 5 min, timeout 10 s') && meta.includes(`team=${run}`), meta.slice(0, 200));
  await t.shot('cabecalho', { selector: '#main .page-header' }, 'Target, interval and label visible in the probe header');
  await t.press('Escape');
  await t.open('/probes');
  await t.type('Name, target or label', `team=${run}`);
  await t.see([probe, 'every 5 min'], { label: 'list: filtering by the new label finds the probe with "every 5 min"' });
  await t.shot('linha-editada', { selector: '#main table' }, 'Row with the new interval');
  t.clean('during the scenario (the 400 of the PUT from the list is the recorded defect)');
});
