// Real browser checks: opens portal pages with the suite's session (the API
// client's cookies) and fails on JavaScript errors, crashed or blank pages,
// failed API calls and missing expected text. Screenshots go to the suite's
// results folder and are attached to its notification.
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { CFG, sleep } from './oop.mjs';

// Noise that is not a portal defect: Grafana Live's websocket (the BFF does
// not upgrade it) and the 403s Grafana's own UI gets as a Viewer.
// HTTP/2 responses carry no reason phrase: "status of 403 ()".
const IGNORE = [/api\/live\/ws/, /status of 403 \((Forbidden)?\)/, /favicon/, /ERR_NETWORK_CHANGED/, /grafana\/api\/teams/];

export async function browser(suite, client, { viewport = { width: 1440, height: 900 } } = {}) {
  const b = await puppeteer.launch({
    executablePath: CFG.chrome, headless: CFG.headless,
    args: ['--no-sandbox', '--ignore-certificate-errors', '--disable-dev-shm-usage'],
    defaultViewport: viewport,
  });
  suite.onCleanup(() => b.close());
  const page = await b.newPage();
  const host = new URL(CFG.url).hostname;
  if (client) {
    await page.setCookie(...[...client.jar].map(([name, value]) => ({ name, value, domain: host, path: '/', secure: CFG.url.startsWith('https'), httpOnly: true })));
  }
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('oop-ui:theme-hint-seen', 'true'); } catch { /* private mode */ } });
  const state = { errors: [], failed: [] };
  page.on('pageerror', (e) => state.errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) state.errors.push(`console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => {
    const u = r.url();
    if (u.includes('/api/') && r.status() >= 400 && !IGNORE.some((x) => x.test(u))) state.failed.push(`${r.status()} ${r.request().method()} ${u.replace(CFG.url, '')}`);
  });
  return { b, page, state, visit: (path, opts) => visit(suite, page, state, path, opts) };
}

// Docker interfaces coming and going on the test machine make Chromium abort
// a navigation with ERR_NETWORK_CHANGED: that is the machine, not the portal.
export async function goto(page, url, opts) {
  for (let i = 0; ; i++) {
    try { return await page.goto(url, opts); } catch (e) {
      if (i >= 4 || !/ERR_NETWORK_CHANGED/.test(e.message)) throw e;
      await sleep(1000);
    }
  }
}

const slug = (p) => p.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';

// expect: strings (or regexps) that must appear in the page's main area.
// allowFailed: regexps of API failures that the page is expected to get.
export async function visit(suite, page, state, path, { expect = [], allowFailed = [], settle = 2500, shot = true, label, waitFor, anonymous = false, allowErrors = [] } = {}) {
  state.errors.length = 0;
  state.failed.length = 0;
  const name = label || `UI ${path}`;
  try {
    await goto(page, CFG.url + path, { waitUntil: 'networkidle2', timeout: 60000 });
  } catch (e) {
    suite.check(`${name}: loads`, false, e.message);
    return null;
  }
  // A lazy route shows <main aria-busy> until its chunk arrives.
  const loaded = await page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"]'), { timeout: 30000 }).then(() => true, () => false);
  if (!loaded) {
    suite.check(`${name}: route chunk loads`, false, `still loading after 30 s; failed: ${state.failed.slice(0, 3).join(' | ') || 'none'}`);
  }
  await sleep(settle);
  if (waitFor) await page.waitForFunction(waitFor, { timeout: 30000 }).catch(() => {});
  let text = '';
  for (let i = 0; i < 10; i++) {
    text = await page.evaluate(() => document.querySelector('#main')?.innerText || document.body.innerText || '');
    // Embedded explorers (Grafana, Jaeger) are same-origin iframes: their text counts too.
    for (const f of page.frames().slice(1)) text += '\n' + await f.evaluate(() => document.body?.innerText || '').catch(() => '');
    if (expect.every((e) => (e instanceof RegExp ? e.test(text) : text.includes(e)))) break;
    await sleep(1500);
  }
  const at = new URL(page.url()).pathname;
  const crashed = /failed to load|something went wrong|new version of the portal/i.test(text);
  const failed = state.failed.filter((f) => !allowFailed.some((r) => r.test(f)));
  const missing = expect.filter((e) => !(e instanceof RegExp ? e.test(text) : text.includes(e)));
  const ok = suite.check(`${name}: renders`, !crashed && text.trim().length > 20 && (anonymous || !at.startsWith('/login')),
    crashed ? 'error boundary shown' : !anonymous && at.startsWith('/login') ? 'redirected to login' : `${text.trim().length} chars`);
  // Signed out, the portal's session probe (/api/me) answers 401 by design.
  const errors = state.errors.filter((e) => !(anonymous && /status of 401/.test(e)) && !allowErrors.some((r) => r.test(e)));
  suite.check(`${name}: no JavaScript errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  suite.check(`${name}: no failed API calls`, failed.length === 0, failed.slice(0, 4).join(' | '));
  if (expect.length) suite.check(`${name}: shows the data`, missing.length === 0, missing.length ? `missing ${missing.map(String).join(', ')}` : expect.map(String).join(', '));
  if (shot) {
    const file = join(suite.dir, `${String(suite.shots.length + 1).padStart(2, '0')}-${slug(path).slice(0, 60)}.png`);
    await page.screenshot({ path: file });
    suite.shots.push(file);
  }
  return { ok, text };
}

// The code a "Get started" method shows, as the user would copy it.
export async function setupSnippet(page, method, { proto } = {}) {
  await goto(page, `${CFG.url}/setup?method=${method}`, { waitUntil: 'networkidle2', timeout: 60000 });
  // The page is a lazy route: networkidle2 can come before its chunk.
  await page.waitForSelector('.codeblock pre', { timeout: 30000 }).catch(() => {});
  await sleep(500);
  if (proto) {
    await page.evaluate((p) => {
      const b = [...document.querySelectorAll('button, [role="tab"], [role="radio"]')].find((x) => x.textContent.trim().toLowerCase() === p);
      b?.click();
    }, proto);
    await sleep(800);
  }
  return page.evaluate(() => [...document.querySelectorAll('pre')].map((p) => p.innerText).join('\n'));
}
