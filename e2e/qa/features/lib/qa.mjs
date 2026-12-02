// Harness of qa/features: one feature (or subfeature) of the portal menu per
// folder. Reuses lib/oop.mjs (session, API keys, OTLP builders, polling) and
// lib/ui.mjs (Chromium with the session, console and API failure capture);
// adds what the campaign asks for:
//
//   - checks by kind: api (data sent == data returned), ui (the screen shows
//     it), ux (console errors, failed API calls, loading/empty states,
//     390 px phone, light and dark themes, time until usable)
//   - cropped screenshots (qa/lib/shot.mjs) in <folder>/results/
//   - results/result.json and the folder's README.md (desk-check test record) written
//     from the SPEC of the test plus what actually happened
//
//   const f = new Feature(import.meta.url, SPEC);
//   await f.run(async (f) => { const c = await f.signIn(); ... await f.screen('/services', {...}) });
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, Client, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { browser, goto } from '../../../lib/ui.mjs';
import { crop } from '../../lib/shot.mjs';

export const FEATURES = resolveDir(import.meta.url, '..');
export const QA_ENV = process.env.QA_ENV || 'qa-feat'; // environment of this campaign's API keys (production has 1 free key slot, shared)
export const REPO = resolveDir(import.meta.url, '../../..');
function resolveDir(url, up) { return join(dirname(fileURLToPath(url)), up); }

const SLOW_MS = 5000;
// Crop containers: portal cards are <section class="card">; the shot.mjs default
// also matches "card-header" and would crop only the card title.
export const CROP_CONTAINER = 'section, article, table, form, aside, [role=dialog], [role=menu]';
const VERDICT = { pass: 'PASSED', warn: 'PASSED WITH NOTES', fail: 'FAILED', blocked: 'BLOCKED' };
// Grafana's own UI as a Viewer (teams/search 403) and its websocket: not portal defects (lib/ui.mjs IGNORE has the rest).
const GRAFANA_NOISE = [/403 GET \/grafana\/api\/(teams|search|user|org)/, /grafana\/api\/(frontend-metrics|plugins)/];

export class Feature {
  constructor(metaUrl, spec) {
    this.dirAbs = dirname(fileURLToPath(metaUrl));
    // spec.root: the campaign folder the test belongs to (qa/features by default; qa/scenarios passes its own).
    this.root = spec.root || FEATURES;
    this.id = relative(this.root, this.dirAbs);
    this.rel = relative(REPO, this.dirAbs);
    this.spec = spec;
    this.out = join(this.dirAbs, 'results');
    rmSync(this.out, { recursive: true, force: true });
    mkdirSync(this.out, { recursive: true });
    this.checks = []; this.notes = []; this.bugs = []; this.ux = []; this.shots = []; this.cleanups = [];
    this.blocked = null;
    this.t0 = Date.now();
    this.run_id = CFG.runId;
    this.n = 0;
    console.log(`# ${this.rel}  (run ${CFG.runId}, ${CFG.url})`);
  }

  // Suite-compatible API (signIn/apiKey in lib/oop.mjs call these).
  check(name, ok, detail = '', kind = 'api') {
    this.checks.push({ name, ok: !!ok, kind, detail: String(detail ?? '') });
    console.log(`${ok ? 'PASS' : kind === 'ux' ? 'WARN' : 'FAIL'}  [${kind}] ${name}${detail !== '' ? `  — ${String(detail).slice(0, 300)}` : ''}`);
    return !!ok;
  }
  ui(name, ok, detail) { return this.check(name, ok, detail, 'ui'); }
  uxc(name, ok, detail) { return this.check(name, ok, detail, 'ux'); }
  info(name, detail = '') { this.notes.push(`${name}: ${detail}`); console.log(`INFO  ${name}  — ${detail}`); }
  skip(name, why) { this.notes.push(`not run: ${name} (${why})`); console.log(`SKIP  ${name} — ${why}`); }
  block(why) { this.blocked = why; console.log(`BLOCKED  ${why}`); }
  bug(b) { this.bugs.push(b); console.log(`BUG [${b.sev}] ${b.title}`); }
  onCleanup(fn) { this.cleanups.unshift(fn); }

  async signIn(mode = 'login') {
    let c;
    try { c = await signIn(this, mode); } catch (e) {
      const last = this.checks.at(-1);
      // 10 failed logins per IP or user in 15 min lock the login (auth.go:27): not a defect of the feature.
      if (last && /429/.test(last.detail)) { this.block(`login refused with 429 (${last.detail.trim()}): locked out after failed attempts on the IP/user`); throw new Error('blocked'); }
      throw e;
    }
    this.client = c;
    return c;
  }

  // An API key in the campaign's environment (created if missing; deleted by qa/features/cleanup.mjs).
  async key(c = this.client, environment = QA_ENV) {
    // A run of many tests shares one key (prepare.mjs); keys are 3 per environment.
    const shared = process.env.QA_KEY_FILE;
    if (shared && environment === QA_ENV && existsSync(shared)) {
      const k = JSON.parse(readFileSync(shared, 'utf8'));
      this.info('API key', `shared by the run (${k.display}, environment ${k.environment})`);
      return k;
    }
    const envs = (await c.get('/api/environments')).json || [];
    if (!envs.some((e) => e.name === environment)) {
      const r = await c.post('/api/environments', { name: environment });
      if (![200, 201, 409].includes(r.status)) throw new Error(`cannot create environment ${environment}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
    }
    return apiKey(this, c, environment);
  }

  async browser(c = this.client) {
    if (this.br) return this.br;
    this.br = await browser(this, c || null);
    return this.br;
  }

  shotPath(name) { this.n += 1; return join(this.out, `${String(this.n).padStart(2, '0')}-${name}.png`); }

  // A cropped screenshot; returns the relative path or null.
  async crop(page, name, target, caption) {
    const file = this.shotPath(name);
    // Clamp the clip to the viewport width (wide tables scroll inside their card on a phone).
    const vw = page.viewport()?.width || 1440;
    const clamped = new Proxy(page, { get: (t, k) => (k === 'screenshot' ? (o) => t.screenshot({ ...o, clip: o.clip && { ...o.clip, width: Math.max(10, Math.min(o.clip.width, vw - o.clip.x)) } }) : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    const ok = await crop(clamped, file, target.text && !target.container ? { ...target, container: CROP_CONTAINER } : target).catch((e) => { console.log(`crop ${name}: ${e.message}`); return false; });
    if (!ok) { this.n -= 1; this.info('screenshot not taken', `${name}: target ${JSON.stringify(target)} not found`); return null; }
    const rel = `results/${basename(file)}`;
    this.shots.push({ file: rel, caption: caption || name });
    return rel;
  }

  // Opens a portal screen in desktop dark, desktop light and 390 px phone.
  // expect: texts that prove the data (checked on desktop dark, kind ui).
  // crops: [{ name, text|selector, caption }] (all in dark; the first one in light and phone too).
  async screen(path, { label = path, expect = [], crops = [], variants = ['dark', 'light', 'mobile'], allowFailed = [], allowErrors = [], frames = false, dataTimeout = 30000, before } = {}) {
    const { page, state } = await this.browser();
    const results = {};
    for (const v of variants) {
      const theme = v === 'light' ? 'catppuccin-latte' : 'kanagawa';
      await page.setViewport(v === 'mobile' ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { width: 1440, height: 900 });
      state.errors.length = 0; state.failed.length = 0;
      const url = `${CFG.url}${path}${path.includes('?') ? '&' : '?'}theme=${theme}`;
      const t0 = Date.now();
      let loadingSeen = false; let usableMs = null; let early = '';
      try {
        await goto(page, url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        const end = Date.now() + 45000;
        while (Date.now() < end) {
          const st = await page.evaluate(() => {
            const m = document.querySelector('#main');
            const busy = !m || m.getAttribute('aria-busy') === 'true' || !!m.querySelector('.skeleton, [aria-busy="true"], .embed-loading');
            // Spinners can be a state ("waiting for the first spans"), not page loading: not counted.
            // Pages outside the shell (login, reset, provisioning) have no #main.
            const page = !m && document.readyState === 'complete' && ![...document.querySelectorAll('.spinner')].some((x) => !x.closest('button')) && document.body.innerText.trim().length > 20;
            return { busy, has: !!m, page, text: (m || document.body).innerText.slice(0, 2000) };
          }).catch(() => ({ busy: true, has: false, text: '' }));
          if (st.busy && st.has) loadingSeen = true;
          if (!early && st.has && st.text.trim()) early = st.text;
          if ((!st.busy && st.has) || st.page) { usableMs = Date.now() - t0; break; }
          await sleep(100);
        }
      } catch (e) {
        this.ui(`${label} [${v}]: loads`, false, e.message);
        continue;
      }
      if (usableMs == null) usableMs = Date.now() - t0;
      if (before) await before(page, v).catch((e) => this.info('before', e.message));
      // Data on screen (the API may still be filling the page after it is usable).
      const tx = async () => {
        let t = await page.evaluate(() => (document.querySelector('#main') || document.body).innerText).catch(() => '');
        if (frames) for (const fr of page.frames().slice(1)) t += '\n' + await fr.evaluate(() => document.body?.innerText || '').catch(() => '');
        return t;
      };
      let text = await tx();
      // innerText follows CSS text-transform (uppercase labels): compare case-insensitively.
      const has = (t, e) => (e instanceof RegExp ? e.test(t) : t.toLowerCase().includes(String(e).toLowerCase()));
      const dEnd = Date.now() + dataTimeout;
      while (expect.length && !expect.every((e) => has(text, e)) && Date.now() < dEnd) { await sleep(700); text = await tx(); }
      const dataMs = Date.now() - t0;
      await sleep(800);
      text = await tx();
      const missing = expect.filter((e) => !has(text, e));
      const crashed = /something went wrong|failed to load|new version of the portal/i.test(text);
      const at = new URL(page.url()).pathname;
      const errors = state.errors.filter((e) => !allowErrors.some((r) => r.test(e)));
      const failed = state.failed.filter((f) => !allowFailed.some((r) => r.test(f)) && !GRAFANA_NOISE.some((r) => r.test(f)));
      const overflow = v === 'mobile' ? await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) : 0;
      const rec = { path, variant: v, usable_ms: usableMs, data_ms: expect.length ? dataMs : null, loading_state_seen: loadingSeen, errors, failed, overflow_px: overflow, missing: missing.map(String), crashed, landed: at, early_text: early.slice(0, 200) };
      this.ux.push(rec);
      results[v] = { text, rec };
      if (v === variants[0]) {
        this.ui(`${label}: renders without a screen error`, !crashed && text.trim().length > 20, crashed ? 'error boundary' : `${text.trim().length} chars, at ${at}`);
        if (expect.length) this.ui(`${label}: shows the data sent`, missing.length === 0, missing.length ? `missing ${missing.map(String).join(', ')}` : expect.map(String).join(', '));
      }
      const uncaught = errors.filter((e) => e.startsWith('pageerror'));
      if (uncaught.length) this.ui(`${label} [${v}]: no JavaScript exception`, false, uncaught.slice(0, 2).join(' | '));
      const f5 = failed.filter((f) => /^5\d\d/.test(f));
      if (f5.length) this.ui(`${label} [${v}]: no 5xx from the API`, false, f5.slice(0, 3).join(' | '));
      this.uxc(`${label} [${v}]: no console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
      this.uxc(`${label} [${v}]: no failing API calls`, failed.length === 0, failed.slice(0, 3).join(' | '));
      this.uxc(`${label} [${v}]: usable in < ${SLOW_MS / 1000} s`, usableMs < SLOW_MS, `${(usableMs / 1000).toFixed(1)} s${expect.length ? `, data in ${(dataMs / 1000).toFixed(1)} s` : ''}`);
      if (v === 'mobile') this.uxc(`${label} [390px]: no horizontal scroll`, overflow <= 1, `${overflow}px`);
      const list = v === variants[0] ? crops : crops.slice(0, 1);
      for (const cr of list) {
        const nm = `${cr.name}${v === variants[0] ? '' : `-${v}`}`;
        await this.crop(page, nm, cr.selector ? { selector: cr.selector, pad: cr.pad, maxHeight: cr.maxHeight } : { text: cr.text, pad: cr.pad, maxHeight: cr.maxHeight, container: cr.container }, `${cr.caption || cr.name}${v === variants[0] ? '' : ` (${v === 'light' ? 'light theme' : 'phone 390 px'})`}`);
      }
    }
    return results;
  }

  // An empty state: a filter that matches nothing must say so, not leave a blank screen.
  async emptyState(path, { label = `${path} (empty)`, want = /no |nothing|empty|none|not found|get started|send data|0 /i, crop: cr } = {}) {
    const { page, state } = await this.browser();
    await page.setViewport({ width: 1440, height: 900 });
    state.errors.length = 0; state.failed.length = 0;
    await goto(page, `${CFG.url}${path}${path.includes('?') ? '&' : '?'}theme=kanagawa`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"], #main .skeleton'), { timeout: 30000 }).catch(() => {});
    await sleep(2500);
    const text = await page.evaluate(() => (document.querySelector('#main') || document.body).innerText).catch(() => '');
    const ok = want.test(text);
    this.uxc(`${label}: empty state explained`, ok, text.replace(/\s+/g, ' ').slice(0, 160));
    if (cr) await this.crop(page, cr.name, cr.selector ? { selector: cr.selector } : { text: cr.text }, cr.caption);
    return { ok, text };
  }

  async run(fn) {
    try {
      const h = await new Client('health').get('/api/healthz').catch(() => null);
      if (h && h.status >= 500) this.block(`platform down: /api/healthz HTTP ${h.status}`);
      if (!this.blocked) await fn(this);
    } catch (e) {
      if (!this.blocked) this.check('test ran to the end', false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message);
    }
    for (const fn of this.cleanups) { try { await fn(); } catch (e) { console.log(`cleanup: ${e.message}`); } }
    this.finish();
  }

  verdict() {
    if (this.blocked) return 'blocked';
    if (this.checks.some((c) => !c.ok && c.kind !== 'ux')) return 'fail';
    if (this.checks.some((c) => !c.ok) || this.bugs.length) return 'warn';
    return 'pass';
  }

  finish() {
    const v = this.verdict();
    const res = {
      feature: this.id, rel: this.rel, findings: relative(this.dirAbs, join(this.root, 'FINDINGS.md')), title: this.spec.title, run: CFG.runId, url: CFG.url, at: new Date(this.t0).toISOString(),
      seconds: Math.round((Date.now() - this.t0) / 1000), verdict: VERDICT[v], blocked: this.blocked,
      passed: this.checks.filter((c) => c.ok).length, failed: this.checks.filter((c) => !c.ok && c.kind !== 'ux').length, warnings: this.checks.filter((c) => !c.ok && c.kind === 'ux').length,
      checks: this.checks, ux: this.ux, bugs: this.bugs, notes: this.notes, shots: this.shots,
    };
    writeFileSync(join(this.out, 'result.json'), JSON.stringify(res, null, 2));
    writeFileSync(join(this.dirAbs, 'README.md'), readme(this.spec, res));
    console.log(`\n${res.verdict}: ${res.passed} ok, ${res.failed} failures, ${res.warnings} notes in ${res.seconds} s`);
    process.exit(0);
  }
}

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const list = (xs) => (xs || []).map((x, i) => `${i + 1}. ${x}`).join('\n');

export function readme(spec, r) {
  const kinds = { api: 'API', ui: 'Screen', ux: 'UX' };
  const uxRows = r.ux.map((u) => `| \`${esc(u.path)}\` | ${u.variant === 'mobile' ? 'phone 390 px' : u.variant === 'light' ? 'desktop, light theme' : 'desktop, dark theme'} | ${(u.usable_ms / 1000).toFixed(1)} s | ${u.data_ms != null ? `${(u.data_ms / 1000).toFixed(1)} s` : '-'} | ${u.loading_state_seen ? 'yes' : 'no'} | ${u.errors.length} | ${u.failed.length ? esc(u.failed.slice(0, 2).join('; ')) : '0'} | ${u.variant === 'mobile' ? `${u.overflow_px} px` : '-'} |`);
  return `# ${spec.title}

> Desk-check test record generated by \`test.mjs\` from the real run against ${r.url}
> at ${r.at.replace('T', ' ').slice(0, 16)} UTC (run \`${r.run}\`, account \`e2e-tests\`, Pro plan).
> To run it again: \`node ${r.rel || `qa/features/${r.feature}`}/test.mjs\` (from the repository root).

**Verdict: ${r.verdict}**${r.blocked ? ` (${r.blocked})` : ''} | ${r.passed} checks ok, ${r.failed} failures, ${r.warnings} UX notes | ${r.seconds} s

## Objective

${spec.objetivo}

## Preconditions

${list(spec.pre)}

## Steps

${list(spec.passos)}

## Input (exact values)

${spec.entrada}

\`<RUN>\` in this run: \`${r.run}\`.

## Expected result

${list(spec.esperado)}

## Actual result

| # | Kind | Check | Result | Detail |
|---|---|---|---|---|
${r.checks.map((c, i) => `| ${i + 1} | ${kinds[c.kind]} | ${esc(c.name)} | ${c.ok ? 'ok' : c.kind === 'ux' ? 'note' : '**failed**'} | ${esc(c.detail).slice(0, 220)} |`).join('\n')}
${r.notes.length ? `\nNotes from the run:\n\n${r.notes.map((n) => `- ${n}`).join('\n')}\n` : ''}
### UI/UX per screen

| Screen | Variant | Usable | Data on screen | Loading state seen | JS/console errors | Failing APIs | Horizontal scroll |
|---|---|---|---|---|---|---|---|
${uxRows.join('\n')}
${r.bugs.length ? `\n### Defects found in this test\n\n${r.bugs.map((b) => `- **[${b.sev}] ${b.title}**${b.known ? ` (already known: ${b.known})` : ''}. ${b.detail || ''}${b.evidence ? ` Evidence: [${b.evidence}](${b.evidence}).` : ''}`).join('\n')}\nDetails, reproduction and suggested fix in [FINDINGS.md](${r.findings || `${'../'.repeat(r.feature.split('/').length)}FINDINGS.md`}).\n` : ''}
## Verdict

**${r.verdict}**${spec.criterio ? `\n\nCriterion: ${spec.criterio}` : ''}

## Evidence

${r.shots.length ? r.shots.map((s) => `- ${s.caption}: [${s.file}](${s.file})\n\n  ![${esc(s.caption)}](${s.file})`).join('\n') : '_no screenshots_'}
- Full output: [results/result.json](results/result.json)
`;
}

// Clicks the visible button/link whose text starts with `text` (inside `within`).
export async function clickText(page, text, within = 'body') {
  const ok = await page.evaluate((t, w) => {
    const root = document.querySelector(w) || document.body;
    const el = [...root.querySelectorAll('button, a, [role=button], [role=tab]')].find((b) => b.offsetParent !== null && b.innerText.trim().toLowerCase().startsWith(t.toLowerCase()));
    if (el && !el.disabled) { el.click(); return true; }
    return el ? 'disabled' : false;
  }, text, within);
  await sleep(900);
  return ok;
}
export async function typeInto(page, selector, text) {
  const el = await page.$(selector);
  if (!el) return false;
  await el.click({ clickCount: 3 });
  await page.keyboard.press('Backspace');
  await el.type(text, { delay: 15 });
  return true;
}
export async function open(f, path, { theme = 'kanagawa', mobile = false } = {}) {
  const { page } = await f.browser();
  await page.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { width: 1440, height: 900 });
  await goto(page, `${CFG.url}${path}${path.includes('?') ? '&' : '?'}theme=${theme}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"], #main .skeleton'), { timeout: 30000 }).catch(() => {});
  await sleep(1200);
  return page;
}
