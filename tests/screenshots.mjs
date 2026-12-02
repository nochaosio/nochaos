// Signs into the portal with a headless Chromium and captures every screen.
// Usage: OOP_LOGIN=alice OOP_PASSWORD=... node screenshots.mjs [outDir] [omarchy-theme]
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'http://localhost:18080';
const out = process.argv[2] || 'screens';
const theme = process.argv[3] || 'kanagawa';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/chromium',
  args: ['--ignore-certificate-errors', '--no-sandbox'],
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});
await mkdir(out, { recursive: true });
const page = await browser.newPage();
await page.evaluateOnNewDocument((t) => { localStorage.setItem('oop-omarchy-theme', t); localStorage.setItem('oop-ui:theme-hint-seen', 'true'); }, theme);

async function shot(name, path, settle = 2500, full = false) {
  if (only && !only.includes(name)) return;
  await page.goto(base + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, settle));
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  console.log(`${out}/${name}.png`);
}

await shot('01-login', '/login', 800);
if (!page.url().endsWith('/login')) await page.goto(base + '/login', { waitUntil: 'networkidle2' }); // ONLY may skip 01-login
if (process.env.DEMO) {
  // Visitor flow: the public demo button, no credentials.
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('live demo'))?.click());
  await page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {});
} else {
  await page.type('input[autocomplete="username"]', process.env.OOP_LOGIN);
  await page.type('input[type="password"]', process.env.OOP_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}), page.click('button[type="submit"]')]);
}

await shot('02-overview', '/?range=15m', 6000, true);
await shot('03-services', '/services?range=15m', 3000);
await shot('03b-service-map', '/service-map?range=15m', 3000);
await shot('03c-errors', '/errors?range=15m', 3000);
await shot('03e-alerts', '/alerts', 3000);
const alertId = await page.evaluate(async () => {
  const rules = await (await fetch('/api/alerts')).json();
  return (rules.find((r) => r.status?.state === 'firing') || rules[0])?.id;
});
if (alertId) {
  await shot('03f-alert-detail', `/alerts/${alertId}`, 2500);
  await shot('03g-alert-edit', `/alerts/${alertId}/edit`, 3000, true);
}
await shot('03h-alert-new', '/alerts/new', 3000, true);
await shot('17-hosts', '/infrastructure/hosts?range=15m', 3000);
await shot('17b-host-detail', '/infrastructure/hosts/db-01?range=15m', 4000, true);
await shot('17c-kubernetes', '/infrastructure/kubernetes?range=15m', 3000, true);
const fp = await page.evaluate(async () => (await (await fetch('/api/errors?range=15m')).json())[0]?.fingerprint);
if (fp) await shot('03d-error-detail', `/errors/${fp}`, 3000);
await shot('04-service-overview', '/services/checkout?range=15m&env=prod', 4000, true);
await shot('05-service-endpoints', '/services/checkout?range=15m&env=prod&tab=endpoints', 3000);
await shot('06-service-traces', '/services/checkout?range=15m&env=prod&tab=traces', 8000);
await shot('07-service-logs', '/services/checkout?range=15m&env=prod&tab=logs', 20000);
await shot('08-traces', '/traces?range=15m&service=frontend', 4000);
const traceId = await page.evaluate(async () => {
  const r = await fetch('/api/traces/search?service=frontend&errors=true&range=15m&limit=20');
  const rows = await r.json();
  const best = rows.sort((a, b) => b.spans - a.spans)[0];
  return best?.trace_id;
});
if (traceId) {
  await shot('08b-trace-detail', `/traces/${traceId}`, 2500);
  if (!only || only.includes('08c-trace-span')) {
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('div[style*="cursor: pointer"]')];
      const err = rows.find((d) => d.querySelector('svg[color="var(--error)"]')) || rows[2];
      err?.click();
    });
    await new Promise((r) => setTimeout(r, 800));
    await page.screenshot({ path: `${out}/08c-trace-span.png` });
    console.log(`${out}/08c-trace-span.png`);
  }
}
await shot('09-logs', '/logs?range=15m', 20000);
await shot('10-metrics', '/metrics?range=15m', 20000);
await shot('11-dashboards', '/dashboards?d=oop-red&range=15m', 20000);
await shot('12-events', '/events?range=15m', 4000);
if (!only || only.includes('12b-event-detail')) {
  await page.evaluate(() => document.querySelector('tbody tr.clickable')?.click());
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: `${out}/12b-event-detail.png` });
  console.log(`${out}/12b-event-detail.png`);
}
await shot('12c-events-errors', '/events?range=15m&status=error', 4000);
await shot('12d-events-sql', '/events?tab=sql', 3000);
await shot('13-setup', '/setup', 2000);
await shot('14-api-keys', '/api-keys', 1500);
await shot('14b-environments', '/environments', 1500);
await shot('14d-privacy', '/privacy', 2500, true);
await shot('14c-services-env', '/services?range=15m&env=dev', 3000);
await shot('15-usage', '/usage', 3000, true);
// Stream analytics (Flink): need make dev STREAM=1 or the cluster.
await shot('20-service-map-table', '/service-map?range=15m&view=table', 3000);
await shot('20b-service-map-focus', '/service-map?range=15m&service=checkout&depth=2', 3000);
await shot('21-slos', '/slos?range=1h', 4000);
const sloId = await page.evaluate(async () => (await (await fetch('/api/slos')).json())[0]?.id);
if (sloId) await shot('21b-slo-detail', `/slos/${sloId}?range=1h`, 4000, true);
await shot('21c-slo-new', '/slos/new', 4000, true);
await shot('22-deployments', '/deployments?range=24h', 3000);
const depId = await page.evaluate(async () => (await (await fetch('/api/deployments?range=24h')).json())[0]?.id);
if (depId) await shot('22b-deployment-detail', `/deployments/${depId}`, 4000, true);
await shot('23-failure-patterns', '/failure-patterns?range=1h', 3000, true);
const fpId = await page.evaluate(async () => (await (await fetch('/api/failure-patterns?range=1h')).json()).patterns?.[0]?.id);
if (fpId) await shot('23b-failure-pattern-detail', `/failure-patterns/${fpId}`, 3000, true);
await shot('24-log-patterns', '/log-patterns?range=15m', 3000);
const lpId = await page.evaluate(async () => (await (await fetch('/api/logs/patterns?range=15m')).json()).patterns?.[0]?.id);
if (lpId) await shot('24b-log-pattern-detail', `/log-patterns/${lpId}?range=15m`, 3000, true);
await shot('25-schema-changes', '/schema?range=24h', 3000);
await shot('25b-schema-current', '/schema?tab=schema&service=checkout', 3000);
await browser.close();
