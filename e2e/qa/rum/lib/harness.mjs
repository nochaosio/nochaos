// Harness for the RUM apps (qa/rum/apps/NN-*): indie-rum account, a per-run
// API key (revoked at the end), the Get started snippet, a local server for
// the app on 127.0.0.1, visitors in real Chromium with a Web Vitals oracle
// independent of the SDK, API queries and cropped screenshots.
//
// Credentials: read at runtime from results/preprod/accounts.json
// (key "indie-rum"); no password or key is written under qa/.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CFG, Client, sleep, until } from '../../../lib/oop.mjs';
import { crop } from '../../lib/shot.mjs';

export { sleep, until, CFG };
export const QA_RUM = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TESTS = resolve(QA_RUM, '../..');
export const TMP = process.env.RUM_TMP || '/tmp/claude-1000/-home-apolzek-Workdir-github-com-nochaosio/fce440a7-ebad-43a8-8d79-076d3ce5e19f/scratchpad/rum';
export const ACCOUNT = process.env.RUM_ACCOUNT || 'indie-rum';
export const KEY_ENV = process.env.RUM_KEY_ENV || 'web';

export const UA = {
  desktop: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

// Oracle: measures in the browser itself, using Google's web-vitals
// definitions, what the SDK should report. Runs before any page script.
const ORACLE = `(() => {
  const q = window.__qa = { lcp: null, cls: 0, inp: null, fcp: null, ttfb: null, interactions: 0, longEvents: [] };
  const po = (type, opts, fn) => { try { new PerformanceObserver((l) => fn(l.getEntries())).observe({ type, buffered: true, ...opts }); } catch (e) {} };
  po('largest-contentful-paint', {}, (es) => { const e = es[es.length - 1]; if (e) q.lcp = Math.round(e.startTime); });
  let wv = 0, ws = 0, wl = 0;
  po('layout-shift', {}, (es) => { for (const e of es) { if (e.hadRecentInput) continue; const t = e.startTime;
    if (wv === 0 || t - wl > 1000 || t - ws > 5000) { wv = e.value; ws = t; } else wv += e.value; wl = t;
    if (wv > q.cls) q.cls = Math.round(wv * 1000) / 1000; } });
  po('event', { durationThreshold: 16 }, (es) => { for (const e of es) {
    if (e.duration >= 40) q.longEvents.push({ name: e.name, d: Math.round(e.duration), id: e.interactionId || 0 });
    if (!e.interactionId) continue; q.interactions++;
    const d = Math.round(e.duration); if (d > (q.inp || 0)) q.inp = d; } });
  po('first-input', {}, (es) => { for (const e of es) { const d = Math.round(e.duration); if (q.inp == null || d > q.inp) q.inp = Math.max(q.inp || 0, d); } });
  po('paint', {}, (es) => { for (const e of es) if (e.name === 'first-contentful-paint') q.fcp = Math.round(e.startTime); });
  try { const n = performance.getEntriesByType('navigation')[0]; if (n && n.responseStart > 0) q.ttfb = Math.round(n.responseStart); } catch (e) {}
})();`;

// Optional capture of the batches the SDK sends, decompressed, to prove what
// leaves the browser (app 11). The real request goes out before decompression.
const CAPTURE = `(() => {
  const sent = window.__qaSent = [];
  const of = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    const p = of.apply(this, arguments);
    if (url.includes('/v1/rum/')) {
      (async () => { try { const b = init && init.body; let text = '';
        if (typeof b === 'string') text = b;
        else if (b) { const h = new Headers((init && init.headers) || {}); const s = new Blob([b]).stream();
          text = await new Response(h.get('content-encoding') === 'gzip' ? s.pipeThrough(new DecompressionStream('gzip')) : s).text(); }
        sent.push({ url, text }); } catch (e) { sent.push({ url, error: String(e) }); } })();
    }
    return p;
  };
})();`;

// Docker interfaces from other agents go up and down on this machine: Chromium
// aborts navigation with ERR_NETWORK_CHANGED. That is the machine, not the portal.
export function retryGoto(page) {
  const orig = page.goto.bind(page);
  page.goto = async (url, opts) => {
    for (let i = 0; ; i++) {
      try { return await orig(url, opts); } catch (e) {
        if (i >= 6 || !/ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/.test(e.message)) throw e;
        await sleep(1500);
      }
    }
  };
  return page;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

// PostgreSQL percentile_cont (linear interpolation), to check the p75.
export function pcont(values, p) {
  const v = values.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const r = p * (v.length - 1); const lo = Math.floor(r); const hi = Math.ceil(r);
  return v[lo] + (v[hi] - v[lo]) * (r - lo);
}
export const RATING = { LCP: [2500, 4000], CLS: [0.1, 0.25], INP: [200, 500], FCP: [1800, 3000], TTFB: [800, 1800] };
export const rate = (n, v) => (v <= RATING[n][0] ? 'good' : v <= RATING[n][1] ? 'needs-improvement' : 'poor');
export const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) <= tol;

export class App {
  constructor(metaUrl, { title } = {}) {
    this.dir = dirname(fileURLToPath(metaUrl));
    this.name = this.dir.split('/').pop();
    this.title = title || this.name;
    this.run = process.env.RUN_ID || `${this.name.slice(0, 2)}-${Date.now().toString(36)}`;
    this.out = join(this.dir, 'results');
    rmSync(this.out, { recursive: true, force: true });
    mkdirSync(this.out, { recursive: true });
    this.checks = [];
    this.data = {};
    this.evidence = [];
    this.cleanups = [];
    this.ingestLog = [];
    this.t0 = Date.now();
    console.log(`# ${this.name}  run=${this.run}  ${CFG.url}`);
  }

  // ok: true/false; soft=true marks a caveat (improvement), not a defect.
  check(name, ok, { expected, got, soft = false, where } = {}) {
    const r = { name, ok: !!ok, expected: expected ?? null, got: got ?? null, soft, where: where || null };
    this.checks.push(r);
    console.log(`${ok ? 'PASS' : soft ? 'WARN' : 'FAIL'}  ${name}  expected=${JSON.stringify(expected)} got=${JSON.stringify(got)}`);
    return !!ok;
  }
  note(k, v) { this.data[k] = v; }
  onCleanup(fn) { this.cleanups.unshift(fn); }

  async setup() {
    const accounts = JSON.parse(readFileSync(join(TESTS, 'results/preprod/accounts.json'), 'utf8'));
    this.acc = accounts[ACCOUNT];
    if (!this.acc) throw new Error(`account ${ACCOUNT} missing from results/preprod/accounts.json`);
    this.c = new Client(ACCOUNT);
    // The portal session is reused across apps (cookie in the scratchpad, outside
    // the repository): login is rate limited and other agents log in too.
    const jarFile = join(TMP, `.portal-session-${ACCOUNT}.json`);
    try { this.c.jar = new Map(JSON.parse(readFileSync(jarFile, 'utf8'))); } catch { /* no saved session */ }
    let me = await this.c.get('/api/me');
    if (me.status !== 200) {
      this.c.jar = new Map();
      let login;
      for (let i = 0; i < 60; i++) {
        login = await this.c.post('/api/auth/login', { login: this.acc.username, password: this.acc.password });
        if (login.status !== 429) break;
        const wait = Math.min(120, Number(login.headers.get('retry-after')) || 30);
        console.log(`INFO  login rate limited (429), retrying in ${wait} s`);
        this.loginRateLimited = (this.loginRateLimited || 0) + 1;
        await sleep(wait * 1000);
      }
      if (login.status !== 200) throw Object.assign(new Error(`login ${ACCOUNT}: HTTP ${login.status}`), { blocked: true });
      mkdirSync(TMP, { recursive: true });
      writeFileSync(jarFile, JSON.stringify([...this.c.jar]), { mode: 0o600 });
      me = await this.c.get('/api/me');
    }
    if (me.status !== 200) throw Object.assign(new Error(`/api/me: HTTP ${me.status}`), { blocked: true });
    this.me = me.json;
    this.ingest = this.me.ingest_url || this.acc.ingest;
    this.note('account', { id: ACCOUNT, tenant: this.me.tenant.id, replay: !!this.me.limits?.rum?.replay, module_rum: this.me.modules.rum });
    if (!this.me.modules.rum) throw Object.assign(new Error('module rum disabled'), { blocked: true });
    // Per-run key in the "web" environment; if the 3-key limit is full,
    // use the "web" key registered on the account (without copying it).
    const r = await this.c.post('/api/tokens', { environment: KEY_ENV });
    if (r.status === 201) {
      const id = r.json.id ?? r.json.token?.id;
      this.key = r.json.plain;
      this.onCleanup(async () => { const d = await this.c.del(`/api/tokens/${id}`); console.log(`key ${r.json.token?.display || id} revoked: HTTP ${d.status}`); });
    } else {
      this.key = this.acc.keys?.[KEY_ENV];
      console.log(`INFO  no room for a new key (HTTP ${r.status}); using the account's ${KEY_ENV} key`);
    }
    this.snippetRaw = await this.fetchSnippet();
    return this;
  }

  // The snippet as Get started shows it, with the run's key and attributes.
  async fetchSnippet() {
    const b = await this.launch({});
    try {
      const page = retryGoto(await b.newPage());
      await this.setCookies(page);
      await page.goto(`${CFG.url}/setup?method=browser`, { waitUntil: 'networkidle2', timeout: 60000 });
      await page.waitForSelector('.codeblock pre', { timeout: 30000 }).catch(() => {});
      await sleep(500);
      const raw = await page.evaluate(() => [...document.querySelectorAll('pre')].map((p) => p.innerText).join('\n'));
      if (!raw.includes('Nochaos.init(')) throw Object.assign(new Error('Get started did not show the browser snippet'), { blocked: true });
      return raw;
    } finally { await b.close(); }
  }

  snippet({ attributes = {}, options = '', assign = 'window.__rec = ' } = {}) {
    const attrs = { release: '2026.10.3', run: this.run, app: this.name, ...attributes };
    let code = this.snippetRaw.split('<YOUR_API_KEY>').join(this.key);
    code = code.replace(/attributes:\s*\{[^}]*\}/, `attributes: ${JSON.stringify(attrs)}`);
    code = code.replace('Nochaos.init({', `${assign}Nochaos.init({${options ? `\n    ${options},` : ''}`);
    return code;
  }

  // Static server for the app (site/ folder), snippet injected at <!--NOCHAOS-->.
  // ?delay=ms delays any response; routes(req, res, url) handles extra routes.
  async serve({ routes, snippet = () => this.snippet(), spa = false, site = join(this.dir, 'site'), transform } = {}) {
    this.requests = [];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      this.requests.push({ method: req.method, path: url.pathname, headers: req.headers, t: Date.now() });
      const delay = Number(url.searchParams.get('delay') || 0);
      if (delay) await sleep(delay);
      if (routes && (await routes(req, res, url))) return;
      let p = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
      let file = join(site, p);
      if (!existsSync(file) && !extname(p) && existsSync(`${file}.html`)) file = `${file}.html`;
      if (!existsSync(file) && spa && !extname(p)) file = join(site, 'index.html');
      if (!file.startsWith(site) || !existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      let body = readFileSync(file);
      const ext = extname(file);
      if (ext === '.html') { body = body.toString().replace('<!--NOCHAOS-->', snippet(url)); if (transform) body = transform(body, url); }
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    server.keepAliveTimeout = 1000;
    this.onCleanup(() => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }));
    this.url = `http://127.0.0.1:${server.address().port}`;
    console.log(`app served at ${this.url}`);
    return this.url;
  }

  async launch({ ua, headless = true, args = [] } = {}) {
    const b = await puppeteer.launch({
      executablePath: CFG.chrome, headless,
      args: ['--no-sandbox', '--disable-dev-shm-usage', ...(ua ? [`--user-agent=${ua}`] : []), ...args],
      defaultViewport: { width: 1280, height: 800 },
    });
    this.onCleanup(() => b.close().catch(() => {}));
    return b;
  }

  // A visitor page with the oracle, a log of collector responses and
  // optional emulation (viewport, CPU, network).
  async newVisitorPage(b, { viewport, cpu, network, capture = false, context } = {}) {
    const page = retryGoto(await (context || b).newPage());
    if (viewport) await page.setViewport(viewport);
    await page.evaluateOnNewDocument(ORACLE);
    if (capture) await page.evaluateOnNewDocument(CAPTURE);
    const cdp = await page.createCDPSession();
    if (cpu) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    if (network) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, ...network }); }
    page.on('response', (r) => { if (r.url().includes('/v1/rum/') && r.request().method() !== 'OPTIONS') this.ingestLog.push({ status: r.status(), url: r.url().replace(this.ingest, ''), t: Date.now() }); });
    page.on('requestfailed', (r) => { if (r.url().includes('/v1/rum/') && r.method() !== 'OPTIONS') this.ingestLog.push({ status: 0, url: r.url().replace(this.ingest, ''), error: r.failure()?.errorText, t: Date.now() }); });
    page.on('requestfailed', (r) => { if (r.url().includes('/sdk/')) this.sdkFailed = [...(this.sdkFailed || []), r.failure()?.errorText]; });
    page.pageErrors = [];
    page.on('pageerror', (e) => page.pageErrors.push(e.message));
    return page;
  }

  // What the oracle measured on the current page.
  async oracle(page) {
    return page.evaluate(() => ({ url: location.href.split(/[?#]/)[0], sessionId: window.__rec?.sessionId, ...window.__qa }));
  }

  // A full visitor: its own browser (clean sessionStorage = new session).
  // fn returns what the test wants to keep (the oracle). If a send to the
  // collector fails with ERR_NETWORK_CHANGED (Docker interfaces from other
  // agents on this machine), the visit is redone: it is machine noise, not the SDK.
  async visitor(opts, fn) {
    for (let attempt = 1; ; attempt++) {
      const before = this.ingestLog.length;
      const b = await this.launch({ ua: opts.ua === undefined ? UA.desktop : opts.ua });
      let out;
      try {
        const page = await this.newVisitorPage(b, opts);
        out = await fn(page);
      } finally { await b.close().catch(() => {}); }
      const noise = this.ingestLog.slice(before).filter((x) => x.status === 0 && /NETWORK_CHANGED|ERR_NETWORK_IO/.test(x.error || ''));
      // SDK that did not even load (portal script aborted for the same reason).
      const noSdk = out && typeof out === 'object' && 'sessionId' in out && !out.sessionId;
      if (noSdk) { this.sdkLoadFailures = (this.sdkLoadFailures || 0) + 1; noise.push({ error: 'SDK did not load' }); }
      if (!noise.length || attempt >= 3) return out;
      this.machineRetries = (this.machineRetries || 0) + 1;
      this.discarded = [...(this.discarded || []), out?.sessionId].filter(Boolean);
      console.log(`INFO  visit redone: ${noise.length} send(s) lost to ERR_NETWORK_CHANGED on the machine`);
    }
  }

  async stop(page) {
    await page.evaluate(() => window.__rec && window.__rec.stop());
    await sleep(1500);
  }

  // --- API -----------------------------------------------------------------
  api(path) { return this.c.get(path); }
  get A() { return `attr.run=${encodeURIComponent(this.run)}`; }

  async waitSessions(n, { range = '1h', closed = true, timeout = 150000, extra = '' } = {}) {
    const last = await until(async () => {
      const r = await this.api(`/api/sessions?range=${range}&${this.A}&limit=100${extra}`);
      const ss = (r.json?.sessions || []).filter((x) => !(this.discarded || []).includes(x.session_id));
      return { done: ss.length >= n && (!closed || ss.every((x) => x.status !== 'active')), ss, j: r.json, status: r.status };
    }, { timeout, every: 4000 });
    return last;
  }

  async waitPageViews(n, { range = '1h', timeout = 120000, bots = false } = {}) {
    return until(async () => {
      const r = await this.api(`/api/rum/vitals?range=${range}&${this.A}${bots ? '&bots=include' : ''}`);
      return { done: (r.json?.page_views || 0) >= n, j: r.json };
    }, { timeout, every: 4000 });
  }

  async session(id) { return (await this.api(`/api/sessions/${id}`)).json; }

  // --- UI ------------------------------------------------------------------
  async setCookies(page) {
    const host = new URL(CFG.url).hostname;
    await page.setCookie(...[...this.c.jar].map(([name, value]) => ({ name, value, domain: host, path: '/', secure: CFG.url.startsWith('https'), httpOnly: true })));
    await page.evaluateOnNewDocument(() => { try { localStorage.setItem('oop-ui:theme-hint-seen', 'true'); } catch { /* */ } });
  }

  async portal({ width = 1440, height = 900 } = {}) {
    if (this._portal && this._portal.width === width) return this._portal.page;
    const b = await this.launch({});
    const page = retryGoto(await b.newPage());
    await page.setViewport({ width, height });
    await this.setCookies(page);
    page.consoleErrors = [];
    page.failedApi = [];
    page.on('pageerror', (e) => page.consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|api\/live\/ws|ERR_NETWORK_CHANGED/.test(m.text())) page.consoleErrors.push(m.text().slice(0, 200)); });
    page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) page.failedApi.push(`${r.status()} ${r.url().replace(CFG.url, '')}`); });
    this._portal = { page, width };
    return page;
  }

  async open(page, path, { waitText, settle = 2500 } = {}) {
    await page.goto(CFG.url + path, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"]'), { timeout: 30000 }).catch(() => {});
    if (waitText) await page.waitForFunction((t) => (document.querySelector('#main') || document.body).innerText.includes(t), { timeout: 30000 }, waitText).catch(() => {});
    await sleep(settle);
    return page.evaluate(() => (document.querySelector('#main') || document.body).innerText);
  }

  async shot(page, file, opts) {
    const path = join(this.out, file);
    const ok = await crop(page, path, opts);
    if (ok) this.evidence.push(`results/${file}`);
    else console.log(`WARN  screenshot ${file}: element not found ${JSON.stringify(opts)}`);
    return ok;
  }

  // Crops a table showing only the rows that contain `text` (the others are
  // hidden during the screenshot) plus the header.
  async shotRows(page, file, { text, table = 'table', card = true }) {
    const found = await page.evaluate(({ text, table }) => {
      const t = [...document.querySelectorAll(table)].find((x) => [...x.querySelectorAll('tbody tr')].some((r) => r.innerText.includes(text)));
      if (!t) return false;
      for (const r of t.querySelectorAll('tbody tr')) if (!r.innerText.includes(text)) r.setAttribute('data-qa-hidden', r.style.display || '1'), (r.style.display = 'none');
      const host = t.closest('.card') || t;
      host.setAttribute('data-qa-shot', '1');
      return true;
    }, { text, table });
    if (!found) { console.log(`WARN  screenshot ${file}: row "${text}" not found`); return false; }
    const ok = await this.shot(page, file, { selector: card ? '[data-qa-shot]' : table });
    await page.evaluate(() => {
      for (const r of document.querySelectorAll('[data-qa-hidden]')) { r.style.display = ''; r.removeAttribute('data-qa-hidden'); }
      document.querySelector('[data-qa-shot]')?.removeAttribute('data-qa-shot');
    });
    return ok;
  }

  // "Pages" tab (or another) of the session inspector, cropped.
  async shotInspector(page, file, tab = 'Pages') {
    await page.evaluate((tab) => { const b = [...document.querySelectorAll('.rp-tabs button')].find((x) => x.textContent.trim().startsWith(tab)); b?.click(); }, tab);
    await sleep(600);
    return this.shot(page, file, { selector: '.rp-inspector' });
  }

  // --- end -----------------------------------------------------------------
  verdict() {
    const hard = this.checks.filter((c) => !c.ok && !c.soft);
    const soft = this.checks.filter((c) => !c.ok && c.soft);
    if (this.blocked) return 'BLOCKED';
    if (hard.length) return 'FAILED';
    if (soft.length) return 'PASSED WITH NOTES';
    return 'PASSED';
  }

  async finish() {
    for (const fn of this.cleanups) { try { await fn(); } catch (e) { console.log(`cleanup: ${e.message}`); } }
    const statuses = {};
    for (const x of this.ingestLog) statuses[`${x.url.replace(/[0-9a-f-]{36}/, ':id')} ${x.status}`] = (statuses[`${x.url.replace(/[0-9a-f-]{36}/, ':id')} ${x.status}`] || 0) + 1;
    const out = {
      app: this.name, title: this.title, run: this.run, url: CFG.url, account: this.data.account, started_at: new Date(this.t0).toISOString(),
      seconds: Math.round((Date.now() - this.t0) / 1000), verdict: this.verdict(), blocked: this.blocked || null,
      passed: this.checks.filter((c) => c.ok).length, failed: this.checks.filter((c) => !c.ok && !c.soft).length, warnings: this.checks.filter((c) => !c.ok && c.soft).length,
      checks: this.checks, collector_responses: statuses, machine_network_retries: this.machineRetries || 0, login_rate_limited: this.loginRateLimited || 0, sdk_load_failures: this.sdkLoadFailures || 0, sdk_request_errors: this.sdkFailed || [], discarded_sessions: this.discarded || [], data: this.data, evidence: this.evidence,
    };
    writeFileSync(join(this.out, 'result.json'), JSON.stringify(out, null, 2));
    console.log(`\n${this.name}: ${out.verdict}  (${out.passed} ok, ${out.failed} failures, ${out.warnings} caveats, ${out.seconds}s)`);
    process.exit(out.verdict === 'FAILED' ? 1 : out.verdict === 'BLOCKED' ? 2 : 0);
  }

  async main(fn) {
    try {
      await this.setup();
      await fn(this);
    } catch (e) {
      if (e.blocked) { this.blocked = e.message; this.check('tenant backend available', false, { expected: 'login, /api/me and snippet ok', got: e.message }); }
      else this.check('run completes', false, { expected: 'no exception', got: e.stack?.split('\n').slice(0, 3).join(' | ') });
    }
    await this.finish();
  }
}

// Values the oracle measured, by url, for comparison with the API.
export function byUrl(list) { const m = {}; for (const o of list) m[o.url] = o; return m; }
export function listDir(p) { try { return readdirSync(p); } catch { return []; } }

export function fmtVital(name, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (name === 'CLS') return value.toFixed(3);
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

const COL = { LCP: 'lcp_ms', CLS: 'cls', INP: 'inp_ms', FCP: 'fcp_ms', TTFB: 'ttfb_ms' };
const ORA = { LCP: 'lcp', CLS: 'cls', INP: 'inp', FCP: 'fcp', TTFB: 'ttfb' };
const TOL = { LCP: 1, CLS: 0.001, INP: 1, FCP: 1, TTFB: 1 };

// Compares what the oracle measured (per session and url) with:
//  1. what the SDK reported and the index stored (page_views of the session detail);
//  2. the /api/rum/vitals aggregate (samples, p50/p75/p95, good/NI/poor)
//     against the percentile_cont of the oracle measurements.
// oracles: [{ sessionId, url, lcp, cls, inp, fcp, ttfb }]
// spec: the "correct" expectation (CLS 0 counts as a sample; a fast-click INP counts).
export async function compareVitals(a, oracles, { range = '1h', metrics = ['LCP', 'CLS', 'INP', 'FCP', 'TTFB'], bots = false } = {}) {
  const details = {};
  for (const id of [...new Set(oracles.map((o) => o.sessionId))]) details[id] = await a.session(id);
  const perPage = [];
  for (const o of oracles) {
    const pv = (details[o.sessionId]?.page_views || []).find((x) => x.url === o.url);
    const row = { session: o.sessionId?.slice(0, 8), url: o.url.replace(a.url, '') || '/' };
    for (const m of metrics) row[m] = { oracle: o[ORA[m]] ?? null, sdk: pv?.vitals?.[COL[m]] ?? null };
    perPage.push(row);
  }
  a.note('vitals_per_page', perPage);
  const api = (await a.api(`/api/rum/vitals?range=${range}&${a.A}${bots ? '&bots=include' : ''}`)).json || {};
  a.note('api_vitals', api);
  const summary = {};
  for (const m of metrics) {
    const vals = oracles.map((o) => o[ORA[m]]).filter((v) => v != null);
    const exp = { samples: vals.length, p50: pcont(vals, 0.5), p75: pcont(vals, 0.75), p95: pcont(vals, 0.95),
      good: vals.filter((v) => rate(m, v) === 'good').length, ni: vals.filter((v) => rate(m, v) === 'needs-improvement').length, poor: vals.filter((v) => rate(m, v) === 'poor').length };
    exp.rating = exp.p75 == null ? null : rate(m, exp.p75);
    const got = (api.metrics || []).find((x) => x.name === m);
    // p75 the platform should compute from the values it stored itself.
    const stored = perPage.map((r) => r[m].sdk).filter((v) => v != null);
    summary[m] = { expected: exp, got: got || null, p75_of_stored_values: pcont(stored, 0.75) };
    // Internal consistency: API p75 = percentile_cont of the stored page_views.
    if (got) a.check(`${m}: API p75 = percentile_cont of stored values`, near(got.p75, pcont(stored, 0.75), TOL[m] + 1e-9), { expected: pcont(stored, 0.75), got: got.p75, where: 'apps/services/internal/rumstore/stats.go:304' });
  }
  a.note('vitals_summary', summary);
  return { perPage, summary, api, details };
}

// Desk-check rows (README): metric, expected, got.
export function vitalsTable(summary) {
  const f = (m, v) => (v == null ? '—' : fmtVital(m, v));
  return Object.entries(summary).map(([m, s]) => `| ${m} | ${s.expected.samples} | ${f(m, s.expected.p75)} (${s.expected.rating || '—'}) | ${s.got ? s.got.samples : 0} | ${s.got ? `${f(m, s.got.p75)} (${s.got.rating})` : 'no card'} |`).join('\n');
}

// Standard UI evidence: vitals card (whole tenant, compared with the API at the
// same moment), the app's row in the Pages table, the run's session list
// and the inspector of one session.
export async function uiEvidence(a, { sessionId, range = '15m', pagesText, sessionsShot = true, inspector = true, prefix = '' } = {}) {
  const page = await a.portal();
  page.consoleErrors.length = 0; page.failedApi.length = 0;
  // The screen covers the whole tenant: other apps running at the same time change
  // the numbers. Compare with the API read right before and right after the screen.
  const before = (await a.api(`/api/rum/vitals?range=${range}&env=web`)).json || {};
  const text = await a.open(page, `/rum?range=${range}&env=web`, { waitText: 'p75' });
  const api = (await a.api(`/api/rum/vitals?range=${range}&env=web`)).json || {};
  const shown = (api.metrics || []).filter((m) => text.includes(fmtVital(m.name, m.p75)) || (before.metrics || []).some((b) => b.name === m.name && text.includes(fmtVital(m.name, b.p75))));
  a.check('UI /rum: vitals cards match the API (same window)', shown.length === (api.metrics || []).length && shown.length > 0,
    { expected: (api.metrics || []).map((m) => `${m.name} ${fmtVital(m.name, m.p75)}`), got: shown.map((m) => m.name) });
  await a.shot(page, `${prefix}ui-rum-vitals.png`, { selector: '.vitals-grid' });
  const host = a.url.replace('http://', '');
  if (pagesText !== false) {
    const ok = await a.shotRows(page, `${prefix}ui-rum-pages.png`, { text: pagesText || host });
    a.check('UI /rum: Pages table shows the app urls', ok, { expected: host, got: ok ? 'row present' : 'missing' });
  }
  a.check('UI /rum: no JavaScript errors or failed API calls', page.consoleErrors.length === 0 && page.failedApi.length === 0, { expected: 0, got: [...page.consoleErrors, ...page.failedApi].slice(0, 4) });
  if (sessionsShot) {
    page.consoleErrors.length = 0; page.failedApi.length = 0;
    await a.open(page, `/sessions?range=1h&${a.A}`, { waitText: 'sessions' });
    await a.shot(page, `${prefix}ui-sessions.png`, { selector: '.card.span3' });
    a.check('UI /sessions: no JavaScript errors or failed calls', page.consoleErrors.length === 0 && page.failedApi.length === 0, { expected: 0, got: [...page.consoleErrors, ...page.failedApi].slice(0, 4) });
  }
  if (inspector && sessionId) {
    page.consoleErrors.length = 0; page.failedApi.length = 0;
    await a.open(page, `/sessions/${sessionId}`, { settle: 3500 });
    await a.shotInspector(page, `${prefix}ui-session-pages.png`, 'Pages');
    a.check('UI /sessions/:id: no JavaScript errors or failed calls', page.consoleErrors.length === 0 && page.failedApi.length === 0, { expected: 0, got: [...page.consoleErrors, ...page.failedApi].slice(0, 4) });
  }
  return { text, api };
}
