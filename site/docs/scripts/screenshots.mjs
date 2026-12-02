// Captures the portal's screens for the docs, with the default theme. Writes
// WebP files into theme/public/screens/. Signs in with OOP_LOGIN and
// OOP_PASSWORD (a local `scripts/dev.sh up` with `dev/populate.py` has data
// on every page).
//
//   OOP_URL=http://localhost:18080 OOP_LOGIN=... OOP_PASSWORD=... node scripts/screenshots.mjs
//   ONLY=services,traces node scripts/screenshots.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'https://nochaos.io';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'theme', 'public', 'screens');
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/chromium',
  args: ['--no-sandbox'],
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('oop-omarchy-theme', 'kanagawa');
  localStorage.setItem('oop-ui:theme-hint-seen', 'true');
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(name, path, settle = 3500) {
  if (only && !only.includes(name)) return;
  await page.goto(base + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await sleep(settle);
  const png = join(out, `${name}.png`);
  await page.screenshot({ path: png });
  // WebP: a fifth of the PNG size for UI screenshots, sharp enough for text.
  execFileSync('magick', [png, '-quality', '86', join(out, `${name}.webp`)]);
  rmSync(png);
  console.log(`screens/${name}.webp`);
}

await page.goto(`${base}/login`, { waitUntil: 'networkidle2' });
if (!process.env.OOP_LOGIN) throw new Error('set OOP_LOGIN and OOP_PASSWORD');
await page.type('input[autocomplete="username"]', process.env.OOP_LOGIN);
await page.type('input[type="password"]', process.env.OOP_PASSWORD || '');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}), page.click('button[type="submit"]')]);
await sleep(2000);

const api = (p) => page.evaluate(async (u) => { try { return await (await fetch(u)).json(); } catch { return null; } }, p);

await shot('overview', '/?range=1h', 6000);
await shot('services', '/services?range=1h');
await shot('service', '/services/checkout?range=1h', 5000);
await shot('service-map', '/service-map?range=1h', 5000);
await shot('traces', '/traces?range=1h&service=checkout', 5000);
const traces = await api('/api/traces/search?service=checkout&range=1h&limit=20');
const traceId = Array.isArray(traces) ? (traces.find((t) => t.spans > 4) || traces[0])?.trace_id : null;
if (traceId) await shot('trace', `/traces/${traceId}?range=1h`, 5000);
await shot('errors', '/errors?range=1h');
await shot('deployments', '/deployments?range=24h');
await shot('failure-patterns', '/failure-patterns?range=24h');
await shot('slos', '/slos');
await shot('logs', '/logs?range=1h', 8000);
await shot('log-patterns', '/log-patterns?range=24h');
await shot('metrics', '/metrics?range=1h', 8000);
await shot('dashboards', '/dashboards', 6000);
await shot('events', '/events?range=24h', 6000);
await shot('hosts', '/infrastructure/hosts?range=1h');
await shot('kubernetes', '/infrastructure/kubernetes?range=1h', 4000);
await shot('web-vitals', '/rum?range=24h');
await shot('sessions', '/sessions?range=24h');
await shot('alerts', '/alerts');
await shot('alert-new', '/alerts/new');
await shot('schema-changes', '/schema');
await shot('setup', '/setup');
await shot('api-keys', '/api-keys');
await shot('environments', '/environments');
await shot('privacy', '/privacy');
await shot('members', '/members');
await shot('usage', '/usage', 4000);
await shot('incidents', '/incidents');
await shot('anomalies', '/anomalies?range=24h', 5000);
await shot('catalog', '/catalog');
await shot('funnels', '/funnels?range=24h', 5000);
await shot('flow', '/flow', 6000);
await shot('templates', '/dashboard-templates');
await shot('notebooks', '/notebooks');
await shot('heartbeats', '/heartbeats');
await shot('probes', '/probes');
await shot('llm', '/llm?range=24h', 5000);
await shot('llm-runs', '/llm-runs?range=24h', 5000);
await shot('mcp', '/ai');
await shot('config-as-code', '/config-as-code');
await shot('audit-log', '/audit-log');

await browser.close();
