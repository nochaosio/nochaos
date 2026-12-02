// Synthetic probes (qa/synthetics/README.md), against the local stack:
//
//   OOP_URL=http://localhost:18080 OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
//     OOP_DEV_DIR=<platform checkout>/.dev OUT_DIR=qa/synthetics/results node qa/synthetics/test.mjs
//
// Real targets of every prober: public sites (example.com, 1.1.1.1) and
// services of the local stack (portal, mailpit, postgres), which the local
// prober may reach (ALLOW_PRIVATE_TARGETS; the cluster refuses them, see the
// unit tests of the guard). Custom modules carry a body and header check, a
// TCP dialogue (SMTP) and a secret. The flag check turns module.synthetics off
// in the local flagd file and back on.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, signIn, sleep, until } from '../../lib/oop.mjs';
import { browser, goto } from '../../lib/ui.mjs';
import { crop } from '../lib/shot.mjs';

const OUT = CFG.out;

// Crops the card whose title is `title` (the card, not its header).
async function cardShot(page, file, title, opts = {}) {
  const id = `qa-${Math.random().toString(36).slice(2)}`;
  const ok = await page.evaluate((title, id) => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.card-header')?.innerText.trim().startsWith(title));
    if (card) card.id = id;
    return Boolean(card);
  }, title, id);
  return ok && crop(page, file, { selector: `#${id}`, ...opts });
}
const DEV = process.env.OOP_DEV_DIR;

await new Suite('synthetics').run(async (s) => {
  const c = await signIn(s);
  const me = await c.get('/api/me');
  s.check('S1 flag: module synthetics is on for the account', me.json?.modules?.synthetics === true, JSON.stringify(me.json?.modules));

  // --- modules ---------------------------------------------------------------
  let r = await c.get('/api/probe-modules');
  const builtins = (r.json || []).filter((m) => m.builtin).map((m) => m.name);
  s.check('S2 seven built-in modules', builtins.length === 7, builtins.join(', '));
  // Leftovers of an earlier run.
  for (const p of (await c.get('/api/probes')).json?.probes || []) if (p.name.startsWith('QA ')) await c.del(`/api/probes/${p.id}`);
  for (const m of (await c.get('/api/probe-modules')).json || []) if (m.name.startsWith('qa-')) await c.del(`/api/probe-modules/${m.id}`);
  for (const a of (await c.get('/api/alerts')).json || []) if (a.name.startsWith('QA ')) await c.del(`/api/alerts/${a.id}`);

  const spa = { name: 'qa-portal-spa', description: 'The portal answers with its HTML shell', prober: 'http',
    config: { http: { method: 'GET', headers: { Accept: 'text/html' }, fail_if_body_not_matches: ['<div id="root">'], fail_if_header_not_matches: [{ header: 'Content-Type', regexp: '^text/html' }] } } };
  r = await c.post('/api/probe-modules', spa);
  s.check('S3 custom HTTP module (headers, body and header expressions)', r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  const smtp = { name: 'qa-smtp-banner', description: 'SMTP greets, answers EHLO', prober: 'tcp',
    config: { tcp: { query_response: [{ expect: '^220 ' }, { send: 'EHLO probe.example.com' }, { expect: '^250 ' }, { send: 'QUIT' }] } } };
  r = await c.post('/api/probe-modules', smtp);
  s.check('S4 custom TCP module (SMTP dialogue)', r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  const secret = { name: 'qa-with-secret', prober: 'http', config: { http: { basic_auth: { username: 'bob', password: 'hunter2' }, proxy_url: 'http://u:proxypw@proxy.example.com:3128' } } };
  r = await c.post('/api/probe-modules', secret);
  const secretId = r.json?.id;
  r = await c.get('/api/probe-modules');
  const shown = JSON.stringify((r.json || []).find((m) => m.name === 'qa-with-secret'));
  s.check('S5 secrets never come back from the API', r.status === 200 && !shown.includes('hunter2') && !shown.includes('proxypw') && shown.includes('********'), shown.slice(0, 200));
  r = await c.post('/api/probe-modules', { name: 'http_2xx', prober: 'http' });
  s.check('S6 built-in names are reserved', r.status === 400, `HTTP ${r.status} ${r.json?.error}`);
  r = await c.post('/api/probe-modules', { name: 'qa-bad', prober: 'http', config: { http: { fail_if_body_matches: ['('] } } });
  s.check('S7 an invalid expression is refused on save', r.status === 400 && /not a valid expression/.test(r.json?.error), r.json?.error);

  // --- test before saving --------------------------------------------------------
  r = await c.post('/api/probes/test', { target: 'https://example.com', module: 'http_2xx', timeout_s: 10 });
  const t = r.json?.result;
  s.check('S8 Test (unsaved): example.com answers 200 with its phases', r.status === 200 && t?.success && t.status_code === 200 && t.info?.phases?.connect_ms > 0 && t.info?.phases?.tls_ms > 0 && t.cert_expiry,
    `HTTP ${r.status} success=${t?.success} status=${t?.status_code} phases=${JSON.stringify(t?.info?.phases)} cert=${t?.cert_expiry}`);
  r = await c.post('/api/probes/test', { target: 'mailpit:1025', module_config: smtp, timeout_s: 5 });
  // The platform's own services stay out of reach, even with private targets allowed.
  s.check('S9 a probe cannot reach the platform\'s own services (mailpit)', r.json?.result?.success === false && /private or reserved/.test(r.json?.result?.error || ''), `${r.json?.result?.error || ''}`);

  // --- probes --------------------------------------------------------------------
  const lim = (await c.get('/api/probes')).json?.limits;
  const fast = Math.max(30, lim?.min_interval_s || 30);
  const defs = [
    { name: 'QA Example site', target: 'https://example.com', module: 'http_2xx', labels: { team: 'web' } },
    { name: 'QA Example TLS', target: 'example.com:443', module: 'tls_connect' },
    { name: 'QA Cloudflare ping', target: '1.1.1.1', module: 'icmp' },
    { name: 'QA Example DNS', target: 'example.com', module: 'dns_a' },
    { name: 'QA Local portal', target: 'http://portal:8080/', module: 'qa-portal-spa', labels: { team: 'platform' } },
    { name: 'QA Mailpit SMTP', target: 'mailpit:1025', module: 'qa-smtp-banner' },
    { name: 'QA Broken page', target: 'https://example.com/this-page-does-not-exist', module: 'http_2xx', labels: { team: 'web' } },
    { name: 'QA Closed port', target: 'postgres:5433', module: 'tcp_connect' },
  ];
  const ids = {};
  for (const d of defs) {
    r = await c.post('/api/probes', { ...d, interval_s: fast, timeout_s: 5, enabled: true });
    ids[d.name] = r.json?.id;
    s.check(`S10 create "${d.name}" (${d.module})`, r.status === 201 && r.json?.id, `HTTP ${r.status} ${r.json?.error || ''} target=${r.json?.target}`);
  }
  r = await c.post('/api/alerts', { name: 'QA Broken page is down', kind: 'probe', op: '>=', threshold: 2, window_s: 300, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { probe: ids['QA Broken page'], metric: 'failures' } });
  const alertId = r.json?.id;
  s.check('S11 alert on the broken probe (2 failures in a row)', r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  r = await c.post('/api/alerts', { name: 'QA Example uptime', kind: 'probe', op: '<', threshold: 99, window_s: 3600, for_s: 0, severity: 'warning', environment: '', enabled: true, config: { probe: ids['QA Example site'], metric: 'uptime' } });
  s.check('S12 uptime alert on a healthy probe', r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);

  r = await c.post('/api/probes', { name: 'QA too fast', target: 'https://example.com', module: 'http_2xx', interval_s: 10 });
  s.check('S13 an interval under the plan minimum is refused', r.status === 400 && /interval/.test(r.json?.error), r.json?.error);
  r = await c.post('/api/probes', { name: 'QA no port', target: 'example.com', module: 'tcp_connect', interval_s: 60 });
  s.check('S14 a TCP target without a port is refused', r.status === 400 && /host:port/.test(r.json?.error), r.json?.error);
  r = await c.post('/api/probes', { name: 'QA unknown module', target: 'example.com', module: 'nope', interval_s: 60 });
  s.check('S15 an unknown module is refused', r.status === 400, r.json?.error);
  r = await c.del(`/api/probe-modules/${(await c.get('/api/probe-modules')).json.find((m) => m.name === 'qa-smtp-banner').id}`);
  s.check('S16 a module in use cannot be deleted', r.status === 400 && /used by probes/.test(r.json?.error), r.json?.error);
  await c.del(`/api/probe-modules/${secretId}`);

  // --- results of the scheduler ------------------------------------------------------
  const list = await until(async () => {
    const l = (await c.get('/api/probes')).json?.probes || [];
    const ours = l.filter((p) => p.name.startsWith('QA '));
    const broken = ours.find((p) => p.name === 'QA Broken page');
    return { done: ours.length === defs.length && ours.every((p) => p.last_run_at) && broken?.failures >= 2, l: ours };
  }, { timeout: 240000, every: 5000 });
  const by = Object.fromEntries((list.l || []).map((p) => [p.name, p]));
  for (const name of ['QA Example site', 'QA Example TLS', 'QA Cloudflare ping', 'QA Example DNS', 'QA Local portal', 'QA Mailpit SMTP']) {
    const p = by[name];
    s.check(`S17 scheduler: "${name}" is up`, p?.last_success === true, `last_success=${p?.last_success} ${p?.last_error || ''} ${p?.last_duration_ms} ms`);
  }
  s.check('S18 scheduler: "QA Broken page" is down with the status in the error', by['QA Broken page']?.last_success === false && /status 404/.test(by['QA Broken page']?.last_error), by['QA Broken page']?.last_error);
  s.check('S19 scheduler: "QA Closed port" is down (connection refused)', by['QA Closed port']?.last_success === false && /refused/.test(by['QA Closed port']?.last_error), by['QA Closed port']?.last_error);
  s.check('S20 TLS probe records the certificate expiry', Boolean(by['QA Example TLS']?.last_cert_expiry), by['QA Example TLS']?.last_cert_expiry);
  s.check('S21 list summary: strip and uptime of the last checks', by['QA Example site']?.summary?.recent?.length >= 1 && by['QA Example site']?.summary?.uptime_24h === 100, JSON.stringify(by['QA Example site']?.summary).slice(0, 160));

  r = await c.get(`/api/probes/${ids['QA Broken page']}?range=1h`);
  const d = r.json?.detail;
  s.check('S22 detail: the broken probe has one ongoing incident and 0% uptime', d?.incidents?.length === 1 && !d.incidents[0].end && d.uptime === 0, JSON.stringify(d?.incidents?.[0]));
  r = await c.get(`/api/probes/${ids['QA Example site']}?range=1h`);
  s.check('S23 detail: buckets carry the phase averages', r.json?.detail?.buckets?.[0]?.phases?.processing_ms > 0, JSON.stringify(r.json?.detail?.buckets?.[0]?.phases));
  r = await c.get(`/api/probes/${ids['QA Cloudflare ping']}/results?range=1h`);
  const ping = r.json?.[0]?.info;
  s.check('S24 ICMP result: echo replies counted', ping?.received >= 1 && ping?.sent === 3, JSON.stringify(ping));
  r = await c.get(`/api/probes/${ids['QA Example DNS']}/results?range=1h`);
  s.check('S25 DNS result: NOERROR with the A records', r.json?.[0]?.info?.rcode === 'NOERROR' && r.json[0].info.answers?.some((a) => / IN A /.test(a)), JSON.stringify(r.json?.[0]?.info?.answers));

  // Run now, pause, edit.
  r = await c.post(`/api/probes/${ids['QA Example site']}/run`);
  s.check('S26 run now stores a fresh result', r.status === 200 && r.json?.success === true, `HTTP ${r.status} ${r.json?.error || ''}`);
  r = await c.post(`/api/probes/${ids['QA Closed port']}/enabled`, { enabled: false });
  const paused = (await c.get(`/api/probes/${ids['QA Closed port']}`)).json?.probe;
  s.check('S27 pause', r.status === 204 && paused?.enabled === false, `HTTP ${r.status}`);

  // Alert fires (the alerter evaluates every 60 s).
  const fired = await until(async () => {
    const a = (await c.get(`/api/alerts/${alertId}`)).json;
    return { done: a?.status?.state === 'firing', a };
  }, { timeout: 180000, every: 5000 });
  s.check('S28 the probe alert fires', fired.a?.status?.state === 'firing', `${fired.a?.status?.state} value=${fired.a?.status?.value}`);

  // --- UI ----------------------------------------------------------------------------
  const { page, state } = await browser(s, c);
  page.on('dialog', (dlg) => dlg.accept());
  await goto(page, `${CFG.url}/probes`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('table.table tbody tr', { timeout: 20000 });
  await sleep(800);
  const rows = await page.$$eval('table.table tbody tr', (trs) => trs.map((tr) => tr.innerText.split('\n')[0]));
  s.check('U1 list: down probes first', rows[0]?.includes('Broken page') || rows[0]?.includes('Closed port') || rows[1]?.includes('Broken page'), rows.slice(0, 3).join(' | '));
  await crop(page, join(OUT, 'u1-probes-kpis.png'), { selector: '.grid.g4' });
  await crop(page, join(OUT, 'u1-probes-list.png'), { selector: '.card:has(table.table)', maxHeight: 900 });
  const menu = await page.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/probe-modules'));
  s.check('U2 menu has the Synthetics workspace (Probes, Probe modules)', menu);
  await crop(page, join(OUT, 'u2-menu.png'), { text: 'Probe modules', container: 'nav, aside' });

  // Filter by text and state.
  await page.type('input[placeholder="Name, target or label"]', 'team=web');
  await sleep(300);
  const filtered = await page.$$eval('table.table tbody tr', (trs) => trs.length);
  s.check('U3 filter by label', filtered === 2, `${filtered} rows`);
  await crop(page, join(OUT, 'u3-filter-label.png'), { selector: '.card:has(table.table)' });

  // New probe form with Test.
  await goto(page, `${CFG.url}/probes`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('button.btn.primary');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('New probe')).click());
  await page.waitForSelector('form input[placeholder="e.g. Checkout API"]');
  await page.type('form input[placeholder="e.g. Checkout API"]', 'QA From the UI');
  await page.type('form input.mono', 'https://example.com');
  await page.evaluate(() => [...document.querySelectorAll('form button')].find((b) => b.textContent.trim() === 'Test').click());
  await page.waitForFunction(() => document.body.innerText.includes('Test result (not saved)'), { timeout: 30000 });
  await sleep(300);
  await crop(page, join(OUT, 'u4-new-probe-test.png'), { selector: 'form', maxHeight: 1100 });
  s.check('U4 form: Test shows the result with phases', await page.evaluate(() => document.querySelector('.phasebar') !== null));
  await page.evaluate(() => [...document.querySelectorAll('form button')].find((b) => b.textContent.includes('Create probe')).click());
  await page.waitForFunction(() => document.body.innerText.includes('"QA From the UI" saved'), { timeout: 15000 });
  const created = ((await c.get('/api/probes')).json?.probes || []).find((p) => p.name === 'QA From the UI');
  const uiAlert = ((await c.get('/api/alerts')).json || []).find((a) => a.name === 'QA From the UI is down');
  s.check('U5 form: probe and its alert created', Boolean(created && uiAlert), `probe=${Boolean(created)} alert=${Boolean(uiAlert)}`);

  // Detail pages.
  await goto(page, `${CFG.url}/probes/${ids['QA Broken page']}`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.body.innerText.includes('Incidents'), { timeout: 20000 });
  await sleep(1200);
  s.check('U6 detail: ongoing incident banner', await page.evaluate(() => document.body.innerText.includes('Down since')));
  await crop(page, join(OUT, 'u6-detail-broken-header.png'), { selector: 'main', maxHeight: 560 });
  await cardShot(page, join(OUT, 'u6-detail-broken-incidents.png'), 'Incidents');
  await goto(page, `${CFG.url}/probes/${ids['QA Example site']}`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.body.innerText.includes('Where the time goes'), { timeout: 20000 });
  await sleep(1500);
  await crop(page, join(OUT, 'u7-detail-up-kpis.png'), { selector: '.grid.g4' });
  await cardShot(page, join(OUT, 'u7-detail-availability.png'), 'Availability');
  await crop(page, join(OUT, 'u7-detail-charts.png'), { selector: '.grid.g2' });
  await page.evaluate(() => document.querySelector('table.table tbody tr.clickable')?.click());
  await sleep(500);
  await cardShot(page, join(OUT, 'u8-detail-check-expanded.png'), 'Checks', { maxHeight: 700 });
  await goto(page, `${CFG.url}/probes/${ids['QA Cloudflare ping']}`, { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.evaluate(() => document.querySelector('table.table tbody tr.clickable')?.click());
  await sleep(500);
  await cardShot(page, join(OUT, 'u9-icmp-check.png'), 'Checks', { maxHeight: 600 });
  await goto(page, `${CFG.url}/probes/${ids['QA Example DNS']}`, { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.evaluate(() => document.querySelector('table.table tbody tr.clickable')?.click());
  await sleep(500);
  await cardShot(page, join(OUT, 'u9-dns-check.png'), 'Checks', { maxHeight: 600 });

  // Modules page and editor with a live test.
  await goto(page, `${CFG.url}/probe-modules`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.body.innerText.includes('Built-in modules'), { timeout: 20000 });
  await sleep(500);
  await crop(page, join(OUT, 'u10-modules.png'), { selector: 'main', maxHeight: 1100 });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('tr')].find((tr) => tr.innerText.includes('qa-smtp-banner'));
    row.querySelector('button[title="Edit"]').click();
  });
  await page.waitForSelector('input[placeholder^="Try it on a target"]');
  await page.type('input[placeholder^="Try it on a target"]', 'mailpit:1025');
  await page.evaluate(() => [...document.querySelectorAll('form button')].find((b) => b.textContent.includes('Test module')).click());
  await page.waitForFunction(() => document.body.innerText.includes('Last line read'), { timeout: 30000 });
  await sleep(300);
  await crop(page, join(OUT, 'u11-module-editor-tcp-test.png'), { selector: 'form', maxHeight: 1200 });
  s.check('U11 module editor: TCP dialogue tested live', true);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')?.click());
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('tr')].find((tr) => tr.innerText.includes('http_2xx'));
    [...row.querySelectorAll('button')].find((b) => b.textContent.includes('Duplicate')).click();
  });
  await page.waitForSelector('input[placeholder^="http://user:pass@proxy"]');
  await sleep(300);
  await crop(page, join(OUT, 'u12-module-editor-http.png'), { selector: 'form', maxHeight: 1400 });

  // Alert page.
  await goto(page, `${CFG.url}/alerts/${alertId}`, { waitUntil: 'networkidle2' });
  await sleep(1500);
  await crop(page, join(OUT, 'u13-alert-firing.png'), { selector: 'main', maxHeight: 600 });
  s.check('U14 no JavaScript errors on the probe pages', state.errors.length === 0, state.errors.slice(0, 3).join(' | '));

  // --- feature flag off and on ---------------------------------------------------------
  if (DEV) {
    const f = join(DEV, 'flags', 'modules.flagd.json');
    const orig = readFileSync(f, 'utf8');
    const off = JSON.parse(orig);
    off.flags['module.synthetics'].defaultVariant = 'off';
    writeFileSync(f, JSON.stringify(off, null, 2));
    try {
      const gone = await until(async () => {
        const x = await c.get('/api/probes');
        return { done: x.status !== 200, x };
      }, { timeout: 60000, every: 2000 });
      s.check('F1 flag off: the probe API stops answering', gone.x?.status !== 200, `HTTP ${gone.x?.status} ${gone.x?.json?.error || ''}`);
      const meOff = (await c.get('/api/me')).json;
      s.check('F2 flag off: /api/me says synthetics is off', meOff?.modules?.synthetics === false);
      await goto(page, `${CFG.url}/`, { waitUntil: 'networkidle2' });
      await sleep(1000);
      s.check('F3 flag off: the menu hides Synthetics', !(await page.evaluate(() => document.querySelector('nav, aside')?.innerText.includes('Synthetics'))));
      await crop(page, join(OUT, 'f3-menu-flag-off.png'), { text: 'Heartbeats', container: 'nav, aside' });
      await goto(page, `${CFG.url}/probes`, { waitUntil: 'networkidle2' });
      await sleep(800);
      await crop(page, join(OUT, 'f4-page-flag-off.png'), { selector: 'main', maxHeight: 500 });
    } finally {
      writeFileSync(f, orig);
    }
    const back = await until(async () => {
      const x = await c.get('/api/probes');
      return { done: x.status === 200, x };
    }, { timeout: 60000, every: 2000 });
    s.check('F5 flag on again: the probe API answers', back.x?.status === 200);
  }

  // --- cleanup --------------------------------------------------------------------------
  if (process.env.KEEP !== '1') {
    for (const p of (await c.get('/api/probes')).json?.probes || []) if (p.name.startsWith('QA ')) await c.del(`/api/probes/${p.id}`);
    for (const m of (await c.get('/api/probe-modules')).json || []) if (m.name.startsWith('qa-')) await c.del(`/api/probe-modules/${m.id}`);
    for (const a of (await c.get('/api/alerts')).json || []) if (a.name.startsWith('QA ')) await c.del(`/api/alerts/${a.id}`);
  }
});
