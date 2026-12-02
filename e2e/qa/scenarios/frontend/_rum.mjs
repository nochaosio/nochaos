// RUM data for the Frontend scenarios, along the customer's path: a
// local page (127.0.0.1) with the Get started snippet (the portal's
// /sdk/nochaos.js script + Nochaos.init with the key of the qa-scn
// environment), visited by a real Chromium with a common browser user agent. An
// oracle in the browser itself measures LCP/CLS/INP with Google's definitions,
// independent of the SDK. Every session carries the attribute run=<RUN>.
import { createServer } from 'node:http';
import puppeteer from 'puppeteer-core';
import { CFG, sleep, until } from '../../../lib/oop.mjs';
import { UA, pcont, rate, retryGoto } from '../../rum/lib/harness.mjs';
import { noisePng } from '../../rum/lib/png.mjs';

export { UA, pcont, rate, sleep, until };
export const RUN = CFG.runId;
/** Sessions of redone visits (lost send): left out of the counts. */
export const DISCARDED = [];

const ORACLE = `(() => {
  const q = window.__qa = { lcp: null, cls: 0, inp: null };
  const po = (type, opts, fn) => { try { new PerformanceObserver((l) => fn(l.getEntries())).observe({ type, buffered: true, ...opts }); } catch (e) {} };
  po('largest-contentful-paint', {}, (es) => { const e = es[es.length - 1]; if (e) q.lcp = Math.round(e.startTime); });
  let wv = 0, ws = 0, wl = 0;
  po('layout-shift', {}, (es) => { for (const e of es) { if (e.hadRecentInput) continue; const t = e.startTime;
    if (wv === 0 || t - wl > 1000 || t - ws > 5000) { wv = e.value; ws = t; } else wv += e.value; wl = t;
    if (wv > q.cls) q.cls = Math.round(wv * 10000) / 10000; } });
  po('event', { durationThreshold: 16 }, (es) => { for (const e of es) { if (!e.interactionId) continue; const d = Math.round(e.duration); if (d > (q.inp || 0)) q.inp = d; } });
})();`;

const HERO = noisePng(240, 112);

/** The Get started snippet (Setup.jsx) with the run's key and attributes. */
export function snippet(c, key, attributes = {}) {
  const attrs = { release: '2026.10.3', run: RUN, ...attributes };
  return `<script src="${CFG.url}/sdk/nochaos.js"></script>
<script>
  window.__rec = Nochaos.init({
    endpoint: '${c.ingest}',
    apiKey: '${key.plain}',
    privacy: 'balanced',
    attributes: ${JSON.stringify(attrs)},
  });
</script>`;
}

/** Simple HTML page with the snippet; body is the content. */
export const html = (title, body, head = '') => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><!--NOCHAOS-->${head}<style>body{font:16px system-ui,sans-serif;margin:0;padding:16px}</style></head><body>${body}</body></html>`;

/**
 * Serves the pages { '/path': html } on 127.0.0.1 with the snippet in place
 * of <!--NOCHAOS-->. /hero.png?delay=ms answers the image after `ms`.
 */
export async function serve(f, snip, pages) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/hero.png') {
      await sleep(Number(url.searchParams.get('delay') || 0));
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(HERO); return;
    }
    const page = pages[url.pathname];
    if (!page) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const body = (typeof page === 'function' ? page(url) : page).replace('<!--NOCHAOS-->', snip);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.keepAliveTimeout = 1000;
  f.onCleanup(() => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  f.info('local site', base);
  return base;
}

/**
 * One visitor: own browser (new session), oracle, common browser user
 * agent (headless is classified as a bot and left out of the metrics).
 * fn(page) makes the visit; at the end the SDK is stopped (sends the last batch and closes the session).
 */
export async function visitor(f, opts = {}, fn) {
  for (let i = 1; ; i++) {
    const out = await visit(f, opts, fn);
    // The SDK did not load or did not send (machine network: other agents' Docker interfaces go up and down): redo.
    if ((out.sessionId && !out.lost) || i >= 3) { if (!out.sessionId || out.lost) f.info('visitor without a confirmed send', JSON.stringify(out.rum)); return out; }
    if (out.sessionId) DISCARDED.push(out.sessionId);
    f.info('visit redone', `session ${out.sessionId || 'no SDK'}, sends ${JSON.stringify(out.rum)}`);
  }
}

async function visit(f, { ua = UA.desktop, viewport = { width: 1280, height: 800 }, mobile = false } = {}, fn) {
  const b = await puppeteer.launch({ executablePath: CFG.chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', `--user-agent=${ua}`], defaultViewport: mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : viewport });
  try {
    const page = retryGoto(await b.newPage());
    const rum = [];
    page.on('response', (r) => { if (r.url().includes('/v1/rum/') && r.request().method() !== 'OPTIONS') rum.push(r.status()); });
    page.on('requestfailed', (r) => { if (r.url().includes('/v1/rum/') && r.method() !== 'OPTIONS') rum.push(r.failure()?.errorText || 'failed'); });
    await page.evaluateOnNewDocument(ORACLE);
    page.pageErrors = [];
    page.on('pageerror', (e) => page.pageErrors.push(e.message));
    const out = (await fn(page)) || {};
    out.sessionId = out.sessionId || await page.evaluate(() => window.__rec?.sessionId).catch(() => null);
    await page.evaluate(() => window.__rec && window.__rec.stop()).catch(() => {});
    await sleep(1500);
    out.rum = rum;
    out.lost = rum.length === 0 || rum.some((x) => typeof x !== 'number' || x >= 400);
    return out;
  } finally { await b.close().catch(() => {}); }
}

/** What the oracle measured on the current page. */
export const oracle = (page) => page.evaluate(() => ({ url: location.href.split(/[?#]/)[0], sessionId: window.__rec?.sessionId, ...window.__qa }));

/** Waits for n closed sessions of the run (attribute run) in the API. */
export async function waitSessions(c, n, { extra = '', timeout = 180000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/sessions?range=1h&attr.run=${encodeURIComponent(RUN)}&limit=100${extra}`);
    const ss = (r.json?.sessions || []).filter((x) => !DISCARDED.includes(x.session_id));
    return { done: ss.length >= n && ss.every((x) => x.status !== 'active'), ss, j: r.json };
  }, { timeout, every: 4000 });
}

/** Waits for the run's page views in /api/rum/pages and returns the rows. */
export async function waitPages(c, test, { env, timeout = 180000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/rum/pages?range=1h&limit=50&env=${env}&attr.run=${encodeURIComponent(RUN)}`);
    const pages = r.json?.pages || [];
    return { done: test(pages), pages };
  }, { timeout, every: 4000 });
}

/** The portal's vital format (apps/portal/src/lib/rum.js fmtVital). */
export function fmtVital(name, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (name === 'CLS') return value.toFixed(3);
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}
export const RATING_LABEL = { good: 'Good', 'needs-improvement': 'Needs work', poor: 'Poor' };

/** Cells of the Pages table row (Web vitals) whose path is `path`. */
export async function pageRow(page, path) {
  return page.evaluate((p) => {
    const tr = [...document.querySelectorAll('#main table.grid-metrics tbody tr')].find((r) => (r.querySelector('td')?.innerText || '').trim().split(/\s/)[0] === p);
    return tr ? [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim()) : null;
  }, path);
}
