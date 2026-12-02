// Browser check of the modules of docs/gaps.md on make dev: every new screen
// renders without console errors or failed API calls, the dashboard
// variables, funnel panel, TV mode and notebook work, and the phone width
// has no horizontal scroll. Screenshots go to the directory given as the
// first argument.
//   OOP_URL=http://localhost:18080 node tests/gaps-ui.mjs /tmp/shots
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'http://localhost:18080';
const out = process.argv[2] || '.dev/gaps-ui';
const login = process.env.OOP_LOGIN || 'alice';
const password = process.env.OOP_PASSWORD || 'alice-password-123';
await mkdir(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) problems.push(`${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => problems.push(`page: ${e.message}`));

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  -> ${detail}`}`);
};
const api = (method, path, body) => page.evaluate(async (m, p, b) => {
  const r = await fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
}, method, path, body);
const settle = () => new Promise((r) => setTimeout(r, 2500));
const text = () => page.evaluate(() => document.querySelector('#main')?.innerText || document.body.innerText);

await page.goto(`${base}/login`, { waitUntil: 'networkidle2' });
const res = await api('POST', '/api/auth/login', { login, password });
check('login', res.status === 200, res.status);

async function visit(path, file, expect) {
  const before = problems.length;
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle2' });
  await settle();
  const t = await text();
  check(`${path} renders`, expect.every((e) => t.toLowerCase().includes(e.toLowerCase())), `missing one of ${expect} in: ${t.slice(0, 300)}`);
  check(`${path} has no errors`, problems.length === before, problems.slice(before).join(' | '));
  await page.screenshot({ path: `${out}/${file}.png` });
}

// Menu entries: the sidebar lists the items of the section of the open page.
for (const [section, items] of [['/', ['/incidents', '/anomalies']], ['/services', ['/catalog']], ['/events', ['/funnels']], ['/dashboards', ['/dashboard-templates', '/notebooks']]]) {
  await page.goto(`${base}${section}`, { waitUntil: 'networkidle2' });
  const nav = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href').split('?')[0]));
  for (const p of items) check(`menu of ${section} has ${p}`, nav.includes(p), nav.join(','));
}

await visit('/dashboard-templates', '01-templates', ['Dashboard templates', 'Service health (RED)', 'Product funnel', 'Install']);
// Install the funnel and business templates and open them.
const boards = [];
for (const id of ['product-funnel', 'business', 'service-red']) {
  const r = await api('POST', `/api/dashboard-tools/templates/${id}/install`, { title: `UI check ${id} ${Date.now()}` });
  check(`install ${id}`, r.status === 201, JSON.stringify(r.body));
  boards.push(r.body?.id);
}
await visit(`/dashboards/${boards[0]}?range=24h`, '02-funnel-dashboard', ['Visit to purchase', 'Visited', 'Purchased', 'Channel']);
await visit(`/dashboards/${boards[1]}?range=1h&var-country=BR`, '03-variables-dashboard', ['Country', 'Revenue']);
const sel = await page.evaluate(() => [...document.querySelectorAll('.db-vars select')].map((s) => s.value));
check('variable value from the URL', sel.includes('BR'), sel.join(','));
await visit(`/dashboards/${boards[2]}?range=1h`, '04-red-dashboard', ['Service', 'Environment', 'Latency p95']);
await page.goto(`${base}/dashboards/${boards[1]}?tv=1&range=1h`, { waitUntil: 'networkidle2' });
await settle();
check('TV mode', (await page.$('.db-tv')) !== null && (await page.evaluate(() => document.body.innerText.includes('Exit TV mode'))));
await page.screenshot({ path: `${out}/05-tv-mode.png` });
await page.keyboard.press('Escape');
await settle();
check('Escape leaves TV mode', (await page.$('.db-tv')) === null);

await visit('/funnels?range=24h', '06-funnels', ['Funnels', 'Counted per', 'Run']);
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Run').click());
await settle();
const ft = await text();
check('funnel builder shows conversion', /from first to last step/.test(ft), ft.slice(0, 400));
await page.screenshot({ path: `${out}/06-funnels.png` });

await visit('/anomalies', '07-anomalies', ['Anomalies', 'signals checked']);

const inc = await api('POST', '/api/incidents', { title: 'UI check: payment latency', severity: 'sev2', commander: 'alice', services: ['payment'] });
await api('POST', `/api/incidents/${inc.body.incident.id}/notes`, { body: 'Payment provider answers in 4 s since 12:40.' });
await visit('/incidents', '08-incidents', ['Incidents', 'Mean time to resolve', 'UI check: payment latency']);
await visit(`/incidents/${inc.body.incident.id}`, '09-incident', ['Timeline', 'Declared SEV2', 'Payment provider answers']);

await api('PUT', '/api/catalog/payment', { team: 'payments', owner: 'alice', tier: 'tier1', oncall: 'payments-primary', runbook_url: 'https://wiki.example.com/payment' });
await visit('/catalog', '10-catalog', ['Service catalog', 'payments', 'Scorecard']);

const nb = await api('POST', '/api/notebooks', { title: 'UI check: checkout investigation', range: '1h', cells: [
  { kind: 'markdown', text: '## Symptom\nCheckout errors **doubled** at 12:40. See [runbook](https://wiki.example.com/checkout).\n- payment slow\n- retries up' },
  { kind: 'query', title: 'Events by type', source: 'events', query: 'count() FROM events BY type TIMESERIES' },
  { kind: 'query', title: 'Error logs share', source: 'logs', query: "percentage(count(), WHERE level = 'error') FROM logs BY service LIMIT 5", viz: 'table', unit: 'percent' },
] });
await visit('/notebooks', '11-notebooks', ['Notebooks', 'UI check: checkout investigation']);
await visit(`/notebooks/${nb.body.id}`, '12-notebook', ['Symptom', 'doubled', 'Events by type']);
const strong = await page.evaluate(() => document.querySelector('.nb-md strong')?.innerText);
check('markdown renders bold', strong === 'doubled', strong);

// Phone width: no horizontal scroll on the new screens.
await page.setViewport({ width: 390, height: 844, isMobile: true });
for (const p of ['/dashboard-templates', '/funnels', '/anomalies', '/incidents', '/catalog', '/notebooks', `/dashboards/${boards[0]}`]) {
  await page.goto(`${base}${p}`, { waitUntil: 'networkidle2' });
  await settle();
  const over = await page.evaluate(() => {
    const m = document.querySelector('#main');
    return Math.max(document.documentElement.scrollWidth - innerWidth, m ? m.scrollWidth - m.clientWidth : 0);
  });
  check(`phone ${p} no horizontal scroll`, over <= 1, `${over}px`);
}
await page.screenshot({ path: `${out}/13-phone-funnel.png` });

// Clean up what the check created.
for (const id of boards) await api('DELETE', `/api/dashboards/${id}`);
await api('DELETE', `/api/incidents/${inc.body.incident.id}`);
await api('DELETE', '/api/catalog/payment');
await api('DELETE', `/api/notebooks/${nb.body.id}`);
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed, screenshots in ${out}`);
process.exit(passed === results.length ? 0 : 1);
