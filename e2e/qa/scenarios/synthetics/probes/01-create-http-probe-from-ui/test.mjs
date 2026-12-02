// Synthetics > Probes, scenario 01: create an HTTP probe through the form, test it before
// saving and see the scheduler's first check reach the list.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { cleanupProbe, findProbe, OK_URL, waitProbe } from '../../_data.mjs';

const probe = name('portal');
await scenario(import.meta.url, {
  title: 'Synthetics > Probes: create an HTTP probe from the UI',
  objetivo: 'As in Datadog Synthetics or New Relic Synthetic monitors, the user registers a public URL, tests it once before saving, creates the probe with the "down" alert already on and sees the first result show up.',
  pre: ['Account `e2e-tests` with a session (Pro plan: minimum interval 30 s, 30 probes)', 'Synthetics module turned on'],
  passos: ['Open Synthetics > Probes and click "New probe"', 'Fill in Name and Target, module `http_2xx` (default), interval 1 min (default)', 'Click "Test"', 'Click "Create probe" with "Alert me after 2 failures in a row" checked (default)', 'Wait for the first check and reload the list'],
  entrada: `- Name: \`qa-s-<RUN>-portal\`\n- Target: \`${OK_URL}\` (the brief suggested /api/healthz, which answers 404 from outside; the portal answers 200)\n- Module \`http_2xx\`, every 1 min, timeout 10 s`,
  esperado: ['Test: result "Up", status 200, phases and certificate, marked "not saved"', 'Notice `"qa-s-<RUN>-portal" saved` and the row in the list', 'API: probe with module http_2xx and interval 60 s; alert `<name> is down` (probe, failures >= 2)', 'After the 1st check: row with 100% uptime and "every 1 min"'],
}, async (f) => {
  const c = await f.signIn();
  const me = await c.get('/api/me');
  if (me.json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  const t = await f.desk('/probes');
  await t.click('New probe', { within: '#main' });
  await t.see(['New probe', 'Check every']);
  await t.type('e.g. Checkout API', probe, { label: 'type the name' });
  await t.type('https://api.example.com/health', OK_URL, { label: 'type the target' });
  await t.click('Test', { within: '#main form', exact: true });
  await t.see(['Test result (not saved)', 'Up', 'Status', '200'], { timeout: 30000 });
  await t.see('Certificate', { label: 'Test shows the TLS certificate' });
  await t.shot('teste', { text: 'Test result (not saved)', container: 'form' }, 'Test before saving: Up, 200, phases and certificate');
  const alertOn = await t.page.$eval('#main form input[type=checkbox]', (x) => x.checked).catch(() => null);
  f.ui('"Alert me after" comes checked on a new probe', alertOn === true, String(alertOn));
  await t.click('Create probe', { within: '#main form' });
  await t.see(`"${probe}" saved`, { label: 'probe saved notice' });
  const p = await findProbe(c, probe);
  if (p?.id) cleanupProbe(f, c, p.id);
  f.check('API: probe created with http_2xx, 60 s, timeout 10 s', p?.module === 'http_2xx' && p?.interval_s === 60 && p?.timeout_s === 10 && p?.enabled === true, JSON.stringify(p && { module: p.module, interval_s: p.interval_s, timeout_s: p.timeout_s, target: p.target }));
  const al = ((await c.get('/api/alerts')).json || []).find((a) => a.config?.probe === p?.id);
  f.check('API: alert "<name> is down", failures >= 2, critical', al?.name === `${probe} is down` && al?.threshold === 2 && al?.op === '>=' && al?.severity === 'critical', JSON.stringify(al && { name: al.name, op: al.op, threshold: al.threshold, severity: al.severity }));
  await t.see(probe, { label: 'probe row in the list' });
  const ran = await waitProbe(c, probe, (x) => x.last_run_at && x.summary?.uptime_24h != null);
  f.check('scheduler ran the 1st check: success', ran?.last_success === true, `last_success=${ran?.last_success} ${ran?.last_error || ''} ${ran?.last_duration_ms} ms`);
  await t.open('/probes');
  await t.type('Name, target or label', probe);
  const row = await t.page.evaluate((n) => [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(n))?.innerText.replace(/\s+/g, ' '), probe);
  f.ui('row: 24 h uptime 100% and "every 1 min"', /100%/.test(row || '') && /every 1 min/.test(row || ''), row);
  const dot = await t.page.evaluate((n) => [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(n))?.querySelector('.dot')?.className, probe);
  f.ui('green dot (up) on the row', /\bok\b/.test(dot || ''), dot);
  await t.shot('lista', { selector: '#main table' }, 'New probe in the list, already with the 1st check');
  t.clean();
});
