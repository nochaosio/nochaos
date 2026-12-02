// Synthetics > Probe modules, scenario 01: the 7 built-in modules show up with a summary of
// what they check, with only "Duplicate"; duplicating opens the editor with a copy.
import { scenario } from '../../../lib/scenario.mjs';
import { clickInRow, rowButton } from '../../_data.mjs';

const BUILTIN = ['http_2xx', 'http_post_2xx', 'http_head', 'tcp_connect', 'tls_connect', 'icmp', 'dns_a'];
await scenario(import.meta.url, {
  title: 'Synthetics > Probe modules: list of the built-in modules',
  objetivo: 'Before creating a probe, the user checks which ways of checking already exist (like the blackbox_exporter modules): name, prober and what each one requires; built-ins cannot be edited or deleted, only duplicated.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on'],
  passos: ['Query `GET /api/probe-modules`', 'Open Synthetics > Probe modules', 'Read the "Built-in modules" card', 'Check the buttons of each row', 'Click "Duplicate" on `http_2xx`', 'Click "Cancel"'],
  entrada: `- expected built-ins: ${BUILTIN.map((x) => `\`${x}\``).join(', ')}`,
  esperado: ['API: 7 built-ins with these names', '"Built-in modules (7)" card with the 7 rows', 'http_2xx: HTTP tag, "GET, expects 2xx", 0 probes; icmp: "3 pings, one reply is enough"', 'Built-ins: Duplicate yes, Edit/Delete no', 'Duplicate: "New module" editor with name `http-2xx-custom` and HTTP prober'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  const api = ((await c.get('/api/probe-modules')).json || []).filter((m) => m.builtin).map((m) => m.name);
  f.check('API: the 7 built-ins', api.length === 7 && BUILTIN.every((x) => api.includes(x)), api.join(', '));
  const t = await f.desk('/probe-modules');
  await t.see(['Built-in modules (7)', ...BUILTIN]);
  const rows = await t.page.evaluate(() => {
    const card = [...document.querySelectorAll('#main section')].find((s) => s.querySelector('h2')?.textContent.startsWith('Built-in'));
    return [...(card?.querySelectorAll('tbody tr') || [])].map((r) => [...r.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim()));
  });
  f.ui('built-in card with 7 rows', rows.length === 7, `${rows.length}`);
  const http = rows.find((r) => r[0].startsWith('http_2xx '));
  f.ui('http_2xx: HTTP, "GET, expects 2xx"', /HTTP/.test(http?.[0] || '') && http?.[1] === 'GET, expects 2xx', http?.join(' | '));
  const icmp = rows.find((r) => r[0].startsWith('icmp'));
  f.ui('icmp: "3 pings, one reply is enough"', icmp?.[1] === '3 pings, one reply is enough', icmp?.join(' | '));
  const dns = rows.find((r) => r[0].startsWith('dns_a'));
  f.ui('dns_a: A record and server', /^A at /.test(dns?.[1] || ''), dns?.[1]);
  let ok = true; const det = [];
  for (const m of BUILTIN) {
    const d = await rowButton(t.page, `${m}`, 'Duplicate'); const e = await rowButton(t.page, m, 'Edit'); const x = await rowButton(t.page, m, 'Delete');
    if (!d.exists || e.exists || x.exists) { ok = false; det.push(m); }
  }
  f.ui('built-ins: only Duplicate (no Edit or Delete)', ok, det.join(', '));
  await t.shot('built-ins', { text: 'Built-in modules', container: 'section' }, 'The 7 built-in modules');
  await clickInRow(f, t.page, 'GET, expects 2xx', 'Duplicate', { label: 'click Duplicate on http_2xx' });
  await t.see(['New module', 'Request headers', 'Test module']);
  const nm = await t.page.$eval('#main form input.input', (x) => x.value).catch(() => '');
  f.ui('copy named http-2xx-custom', nm === 'http-2xx-custom', nm);
  const on = await t.page.$eval('#main form .segmented button.on', (x) => x.textContent).catch(() => '');
  f.ui('copy with HTTP prober', on === 'HTTP', on);
  await t.click('Cancel', { within: '#main form', exact: true });
  await t.notSee('Test module', { label: 'Cancel closes the editor without creating anything' });
  const after = ((await c.get('/api/probe-modules')).json || []).filter((m) => !m.builtin && m.name === 'http-2xx-custom');
  f.check('nothing created on cancel', after.length === 0, `${after.length}`);
  t.clean();
});
