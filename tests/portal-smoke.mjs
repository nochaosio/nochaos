// Portal smoke test: signs in, opens every screen (and detail pages found
// through the API) in several Omarchy themes and on a phone viewport, and
// fails on JavaScript errors, blank or crashed pages and horizontal page
// scroll. Also drives the keyboard shortcuts. Screenshots go to OUT.
// Usage: OOP_URL=http://localhost:18080 OOP_LOGIN=alice OOP_PASSWORD=... node portal-smoke.mjs [outDir]
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'http://localhost:18080';
const out = process.argv[2] || 'smoke';
const themes = (process.env.THEMES || 'kanagawa,catppuccin-latte,van-gogh').split(',');
// Noise that is not a portal defect: the session probe before login,
// Grafana Live's websocket (the BFF proxy does not upgrade it) and the 403
// Grafana's own dashboard browser gets for teams/search as a Viewer.
const IGNORE = [/status of 401/, /api\/live\/ws/, /status of 403 \(Forbidden\)/];

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.log(`  FAIL ${msg}`);
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/chromium',
  args: ['--no-sandbox', '--ignore-certificate-errors'],
  defaultViewport: { width: 1440, height: 900 },
});
await mkdir(out, { recursive: true });
const page = await browser.newPage();
let errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !IGNORE.some((r) => r.test(m.text())) && errors.push(`console: ${m.text()}`));
await page.evaluateOnNewDocument(() => localStorage.setItem('oop-ui:theme-hint-seen', 'true'));

await page.goto(`${base}/login`, { waitUntil: 'networkidle2' });
await page.type('input[autocomplete="username"]', process.env.OOP_LOGIN || 'alice');
await page.type('input[type="password"]', process.env.OOP_PASSWORD || '');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}), page.click('button[type="submit"]')]);
if (page.url().endsWith('/login')) {
  console.log('login failed');
  process.exit(1);
}

// Detail pages from live data, when there is any.
const ids = await page.evaluate(async () => {
  const get = async (u) => { try { const r = await fetch(u); return r.ok ? r.json() : null; } catch { return null; } };
  const [errs, deps, fps, lps, slos, hosts, alerts, sessions] = await Promise.all([
    get('/api/errors?range=1h'), get('/api/deployments?range=24h'), get('/api/failure-patterns?range=24h'),
    get('/api/log-patterns?range=1h'), get('/api/slos'), get('/api/infra/hosts?range=1h'), get('/api/alerts'),
    get('/api/sessions?range=1h&status=closed'),
  ]);
  const first = (x, k) => (Array.isArray(x) ? x : x?.items || x?.patterns || x?.hosts || x?.slos || [])[0]?.[k];
  return {
    error: first(errs, 'fingerprint'), deployment: first(deps, 'id'), pattern: first(fps, 'id'),
    logPattern: first(lps, 'id'), slo: first(slos, 'id'), host: first(hosts, 'host'), alert: first(alerts, 'id'),
    session: (sessions?.sessions || []).find((x) => x.replay)?.session_id,
  };
});

const routes = [
  '/', '/alerts', '/alerts/new', '/services', '/services/checkout', '/services/checkout?tab=endpoints', '/services/checkout?tab=traces',
  '/services/checkout?tab=dashboard', '/service-map', '/traces', '/errors', '/deployments', '/failure-patterns', '/slos', '/slos/new',
  '/infrastructure/hosts', '/infrastructure/kubernetes', '/logs', '/log-patterns', '/metrics', '/dashboards', '/events', '/schema',
  '/rum', '/sessions', '/sessions?has_errors=true&browser=Chrome', '/setup?method=browser',
  '/setup', '/environments', '/api-keys', '/privacy', '/appearance', '/usage',
  // Every other page of the menu (lib/nav.js NAV and SETTINGS_NAV).
  '/incidents', '/anomalies', '/catalog', '/funnels', '/flow', '/dashboard-templates', '/notebooks',
  '/probes', '/heartbeats', '/probe-modules', '/llm', '/llm-runs', '/llm-prices',
  '/notifications', '/ai', '/members', '/audit-log', '/config-as-code', '/security',
  ids.error && `/errors/${ids.error}`, ids.deployment && `/deployments/${ids.deployment}`, ids.pattern && `/failure-patterns/${ids.pattern}`,
  ids.logPattern && `/log-patterns/${ids.logPattern}`, ids.slo && `/slos/${ids.slo}`, ids.host && `/infrastructure/hosts/${encodeURIComponent(ids.host)}`,
  ids.alert && `/alerts/${ids.alert}`, ids.session && `/sessions/${ids.session}`,
].filter(Boolean);
// The settings pages are reachable from the menu, not only by search: the
// left sidebar lists them on a settings page (the top bar layout's groupbar does).
await page.goto(`${base}/setup`, { waitUntil: 'networkidle2', timeout: 60000 });
const menuLinks = await page.evaluate(() => [...document.querySelectorAll('#main-menu a, .gb-tabs a')].map((a) => new URL(a.href).pathname));
for (const p of ['/environments', '/api-keys', '/notifications', '/audit-log', '/security']) {
  if (!menuLinks.includes(p)) fail(`settings menu: no link to ${p} on /setup`);
}

console.log(`${routes.length} routes (detail pages found: ${Object.entries(ids).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'})`);

async function visit(path, label) {
  errors = [];
  await page.goto(base + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch((e) => fail(`${label} ${path}: ${e.message}`));
  await new Promise((r) => setTimeout(r, Number(process.env.SETTLE || 1500)));
  const state = await page.evaluate(() => ({
    main: document.querySelector('#main')?.innerText.trim().length || 0,
    crashed: /failed to load|new version of the portal/i.test(document.querySelector('#main')?.innerText || ''),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    path: location.pathname,
  }));
  if (state.main < 20) fail(`${label} ${path}: blank page`);
  if (state.crashed) fail(`${label} ${path}: error boundary shown`);
  if (state.overflow > 1) fail(`${label} ${path}: horizontal scroll of ${state.overflow}px`);
  if (state.path === '/login') fail(`${label} ${path}: bounced to login`);
  for (const e of errors) fail(`${label} ${path}: ${e}`);
  const name = `${label}-${path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'overview'}`;
  await page.screenshot({ path: `${out}/${name}.png` });
}

for (const theme of themes) {
  console.log(`theme ${theme}`);
  await page.evaluate((t) => localStorage.setItem('oop-omarchy-theme', t), theme);
  for (const r of routes) await visit(r, theme);
}

console.log('phone viewport');
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
for (const r of ['/', '/services', '/services/checkout', '/service-map', '/logs', '/api-keys', '/appearance']) await visit(r, 'phone');
await page.setViewport({ width: 1440, height: 900 });

console.log('keyboard');
await page.goto(`${base}/`, { waitUntil: 'networkidle2' });
await page.keyboard.press('/');
await page.waitForSelector('.palette input', { timeout: 3000 }).catch(() => fail('keys: / did not open the launcher'));
await page.keyboard.type('service map');
await new Promise((r) => setTimeout(r, 300));
await page.keyboard.press('Enter');
await new Promise((r) => setTimeout(r, 1000));
if (!page.url().includes('/service-map')) fail(`keys: launcher Enter went to ${page.url()}`);
await page.keyboard.down('Control');
await page.keyboard.press('k');
await page.keyboard.up('Control');
await page.waitForSelector('.palette', { timeout: 3000 }).catch(() => fail('keys: ctrl+k did not open the launcher'));
await page.keyboard.press('Escape');
await new Promise((r) => setTimeout(r, 300));
if (await page.$('.palette')) fail('keys: Escape did not close the launcher');
await page.keyboard.press('g');
await page.keyboard.press('1');
await new Promise((r) => setTimeout(r, 800));
if (new URL(page.url()).pathname !== '/') fail(`keys: g 1 went to ${page.url()}`);
const before = await page.evaluate(() => document.documentElement.dataset.omarchy);
await page.keyboard.press('t');
await new Promise((r) => setTimeout(r, 300));
const after = await page.evaluate(() => document.documentElement.dataset.omarchy);
if (!after || after === before) fail(`keys: t did not change the theme (${before} -> ${after})`);
await page.keyboard.down('Shift');
await page.keyboard.press('T');
await page.keyboard.up('Shift');
await new Promise((r) => setTimeout(r, 300));
if ((await page.evaluate(() => document.documentElement.dataset.omarchy)) !== before) fail('keys: shift+t did not go back');
// Shortcuts must not fire while typing in a field.
await page.goto(`${base}/services`, { waitUntil: 'networkidle2' });
await page.click('.card-header input');
await page.keyboard.type('t/g1');
if (await page.$('.palette')) fail('keys: shortcuts fired inside an input');
if ((await page.evaluate(() => document.documentElement.dataset.omarchy)) !== before) fail('keys: t changed the theme while typing');

await browser.close();
console.log(failures.length ? `\n${failures.length} failure(s)` : `\nall ${routes.length} routes x ${themes.length} themes, phone and keyboard ok`);
process.exit(failures.length ? 1 : 0);
