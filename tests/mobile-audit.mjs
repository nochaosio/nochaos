// Phone audit of the portal: signs in, opens every screen on a phone
// viewport, takes a full-page screenshot and reports what a person on a
// phone would trip on: horizontal page scroll, elements running off the
// screen outside a scroll area, tap targets too small to hit, tiny text.
// Usage: OOP_URL=http://localhost:5173 OOP_LOGIN=alice OOP_PASSWORD=... node mobile-audit.mjs [outDir] [route ...]
import { mkdir, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'http://localhost:18080';
const out = process.argv[2] || 'mobile-audit';
const only = process.argv.slice(3);
const W = Number(process.env.W || 390), H = Number(process.env.H || 844);

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', args: ['--no-sandbox'], defaultViewport: { width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } });
await mkdir(out, { recursive: true });
const page = await browser.newPage();
let errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.evaluateOnNewDocument(() => localStorage.setItem('oop-ui:theme-hint-seen', 'true'));
await page.goto(`${base}/login`, { waitUntil: 'networkidle2' });
await page.waitForSelector('input[type="password"]', { timeout: 30000 });
await page.screenshot({ path: `${out}/login.png`, fullPage: true });
await page.type('input[autocomplete="username"]', process.env.OOP_LOGIN || 'alice');
await page.type('input[type="password"]', process.env.OOP_PASSWORD || '');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}), page.click('button[type="submit"]')]);
if (page.url().endsWith('/login')) { console.log('login failed'); process.exit(1); }

const ids = await page.evaluate(async () => {
  const get = async (u) => { try { const r = await fetch(u); return r.ok ? r.json() : null; } catch { return null; } };
  const first = (x, k) => (Array.isArray(x) ? x : x?.items || x?.patterns || x?.hosts || x?.slos || x?.services || x?.traces || x?.sessions || [])[0]?.[k];
  const f = async (u, k) => first(await get(u), k);
  return {
    error: await f('/api/errors?range=1h', 'fingerprint'), deployment: await f('/api/deployments?range=24h', 'id'), pattern: await f('/api/failure-patterns?range=24h', 'id'),
    logPattern: await f('/api/log-patterns?range=1h', 'id'), slo: await f('/api/slos', 'id'), host: await f('/api/infra/hosts?range=1h', 'host'), alert: await f('/api/alerts', 'id'),
    session: await f('/api/sessions?range=1h', 'session_id'), service: await f('/api/red/services?range=1h', 'service'), incident: await f('/api/incidents', 'id'),
    dashboard: await f('/api/dashboards', 'id'), notebook: await f('/api/notebooks', 'id'), probe: await f('/api/probes', 'id'), trace: await f('/api/traces/search?range=1h&limit=1', 'trace_id'),
  };
});
const e = encodeURIComponent;
const routes = (only.length ? only : [
  '/', '/alerts', '/alerts/new', ids.alert && `/alerts/${ids.alert}`, '/incidents', ids.incident && `/incidents/${ids.incident}`, '/anomalies', '/notifications',
  '/services', ids.service && `/services/${e(ids.service)}`, ids.service && `/services/${e(ids.service)}?tab=endpoints`, '/service-map', '/traces', ids.trace && `/traces/${ids.trace}`,
  '/errors', ids.error && `/errors/${ids.error}`, '/deployments', '/failure-patterns', ids.pattern && `/failure-patterns/${ids.pattern}`, '/catalog',
  '/infrastructure/hosts', ids.host && `/infrastructure/hosts/${e(ids.host)}`, '/infrastructure/kubernetes',
  '/logs', '/log-patterns', ids.logPattern && `/log-patterns/${ids.logPattern}`, '/metrics', '/events', '/funnels', '/schema', '/flow',
  '/dashboards', ids.dashboard && `/dashboards/${ids.dashboard}`, '/dashboard-templates', '/notebooks', ids.notebook && `/notebooks/${ids.notebook}`,
  '/slos', '/slos/new', ids.slo && `/slos/${ids.slo}`, '/probes', ids.probe && `/probes/${ids.probe}`, '/probe-modules', '/heartbeats',
  '/llm', '/llm-runs', '/llm-prices', '/ai', '/rum', '/sessions', ids.session && `/sessions/${ids.session}`,
  '/setup', '/environments', '/api-keys', '/tokens', '/members', '/security', '/privacy', '/appearance', '/audit-log', '/config-as-code',
]).filter(Boolean);

const report = [];
// The menu: a drawer opened from the top bar.
await page.goto(`${base}/`, { waitUntil: 'networkidle2' });
if (await page.$('.wb-menu')) { await page.click('.wb-menu'); await new Promise((r) => setTimeout(r, 400)); await page.screenshot({ path: `${out}/menu.png` }); }
for (const path of routes) {
  errors = [];
  await page.goto(base + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, Number(process.env.SETTLE || 1200)));
  const m = await page.evaluate(() => {
    const vw = window.innerWidth;
    const sel = (el) => {
      const parts = [];
      for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) parts.unshift(n.tagName.toLowerCase() + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : ''));
      return parts.join(' > ');
    };
    // Inside a horizontal scroll area (or a fixed, clipped ancestor) running past the edge is by design.
    const scrolls = (el) => { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if ((o === 'auto' || o === 'scroll') && n.scrollWidth > n.clientWidth + 1) return true; if (getComputedStyle(n).position === 'fixed' && n.getBoundingClientRect().right <= 0) return true; } return false; };
    const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0; };
    const off = [], small = [], tiny = new Map();
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if ((r.right > vw + 1 || r.left < -1) && !scrolls(el)) off.push(`${sel(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
      if (el.matches('button, a[href], input:not([type=hidden]), select, [role=button], summary') && (r.height < 30 || r.width < 30) && !scrolls(el)) small.push(`${sel(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      if (el.childElementCount === 0 && el.textContent.trim().length > 2) { const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 11) tiny.set(sel(el), fs); }
    }
    // Scroll areas wider than the screen: fine for tables, a smell for everything else.
    const wide = [...document.querySelectorAll('body *')].filter((el) => visible(el) && el.scrollWidth > el.clientWidth + 8 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)).map((el) => `${sel(el)} ${el.clientWidth}/${el.scrollWidth}`);
    return { overflow: document.documentElement.scrollWidth - vw, height: document.documentElement.scrollHeight, off: [...new Set(off)].slice(0, 12), small: [...new Set(small)].slice(0, 12), smallCount: small.length, tiny: [...tiny].slice(0, 8).map(([k, v]) => `${k} ${v}px`), tinyCount: tiny.size, wide: wide.slice(0, 8), main: document.querySelector('#main')?.innerText.trim().length || 0 };
  });
  const name = path.replace(/\?.*tab=/, '_tab_').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 60) || 'overview';
  // The page scrolls inside #main: grow the viewport to its content so the screenshot shows all of it.
  const extra = await page.evaluate(() => { const c = document.querySelector('#main'); return c ? Math.max(0, c.scrollHeight - c.clientHeight) : 0; });
  if (extra) { await page.setViewport({ width: W, height: Math.min(H + extra, 7000), isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); await new Promise((r) => setTimeout(r, 500)); }
  await page.screenshot({ path: `${out}/${name}.png` }).catch(() => {});
  if (extra) await page.setViewport({ width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  report.push({ path, name, ...m, errors });
  console.log(`${m.overflow > 1 || m.off.length ? 'BAD ' : 'ok  '} ${path}  overflow ${m.overflow}px, off-screen ${m.off.length}, small targets ${m.smallCount}, tiny text ${m.tinyCount}, scroll areas ${m.wide.length}, height ${m.height}${errors.length ? ', JS errors ' + errors.length : ''}`);
}
await writeFile(`${out}/report.json`, JSON.stringify(report, null, 1));
await browser.close();
