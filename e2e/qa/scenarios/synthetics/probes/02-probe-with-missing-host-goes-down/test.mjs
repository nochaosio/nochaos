// Synthetics > Probes, scenario 02: a probe for a host that does not resolve goes Down,
// shows the error in the list, shows up in the "Down" filter and opens an incident in the detail.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { cleanupProbe, findProbe, waitProbe } from '../../_data.mjs';

const probe = name('fora');
const target = `https://${probe}.invalid/`;
await scenario(import.meta.url, {
  title: 'Synthetics > Probes: probe for a missing host goes down',
  objetivo: 'The value of a synthetic monitor is warning when the target goes down: a host that does not resolve has to go Down with a clear reason in the list, in the "Down" filter and in the detail (open incident), as in Datadog Synthetics.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on'],
  passos: ['New probe with the `.invalid` target and "Alert me after" unchecked', 'Click "Test"', 'Create and wait for 1 check', 'Filter the list by name and click "Down" and "Up"', 'Open the probe'],
  entrada: `- Name: \`qa-s-<RUN>-fora\`\n- Target: \`${'https://qa-s-<RUN>-fora.invalid/'}\` (reserved TLD, never resolves)\n- interval 30 s`,
  esperado: ['Test: "Down" with a DNS error (no such host)', 'List: red dot and the error below the target', '"Down": the row shows up; "Up": "No probe matches the filters"', 'Detail: Down badge, "Down since" strip, "ongoing" incident, "down" check in the log', 'No alert created (box unchecked)'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  const t = await f.desk('/probes');
  await t.click('New probe', { within: '#main' });
  await t.type('e.g. Checkout API', probe, { label: 'type the name' });
  await t.type('https://api.example.com/health', target, { label: 'type the target' });
  await t.select('Check every', '30 s');
  await t.click('Alert me after', { within: '#main form', label: 'uncheck "Alert me after"' });
  await t.click('Test', { within: '#main form', exact: true });
  await t.see(['Test result (not saved)', 'Down'], { timeout: 30000 });
  const err = await t.page.$eval('#main form .form-error', (x) => x.innerText).catch(() => '');
  f.ui('Test: DNS error explained', /no such host|lookup|resolve|NXDOMAIN/i.test(err), err.slice(0, 160));
  await t.click('Create probe', { within: '#main form' });
  await t.see(`"${probe}" saved`);
  const p0 = await findProbe(c, probe);
  if (p0?.id) cleanupProbe(f, c, p0.id);
  f.check('API: probe with a 30 s interval', p0?.interval_s === 30, p0?.interval_s);
  const al = ((await c.get('/api/alerts')).json || []).filter((a) => a.config?.probe === p0?.id);
  f.check('no alert created (box unchecked)', al.length === 0, `${al.length} alerts`);
  const p = await waitProbe(c, probe, (x) => x.last_run_at && x.last_success === false, { timeout: 150000 });
  f.check('scheduler: probe down with a DNS error', p?.last_success === false && /no such host|lookup|resolve/i.test(p?.last_error || ''), p?.last_error);
  await t.open('/probes');
  await t.type('Name, target or label', probe);
  const row = await t.page.evaluate((n) => { const r = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(n)); return r ? { text: r.innerText.replace(/\s+/g, ' '), dot: r.querySelector('.dot')?.className } : null; }, probe);
  f.ui('list: red dot', /\berror\b/.test(row?.dot || ''), row?.dot);
  f.ui('list: error visible below the target', /no such host|lookup|resolve/i.test(row?.text || ''), row?.text?.slice(0, 200));
  await t.shot('lista-down', { selector: '#main table' }, 'Probe down with the reason');
  await t.click('Down', { within: '#main .segmented', exact: true });
  await t.see(probe, { label: '"Down" filter: the row shows up' });
  await t.click('Up', { within: '#main .segmented', exact: true });
  await t.see('No probe matches the filters', { label: '"Up" filter: no row, message' });
  await t.click('All', { within: '#main .segmented', exact: true });
  await t.clickRow(probe);
  t.expectUrl(new RegExp(`/probes/${p0?.id}`), 'detail URL with the probe id');
  await t.see(['Down since', 'ongoing', 'down'], { timeout: 40000 });
  const badge = await t.page.evaluate(() => [...document.querySelectorAll('#main .badge')].map((x) => x.textContent.trim())[0]);
  f.ui('title badge: Down', badge === 'Down', badge);
  await t.shot('detalhe-down', { selector: '#main', maxHeight: 900 }, 'Detail: open incident strip');
  t.clean();
});
