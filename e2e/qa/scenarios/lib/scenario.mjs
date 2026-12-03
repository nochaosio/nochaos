// Harness of qa/scenarios: one desk test per scenario of a
// portal menu item, run alone in its own process with its own data. Where
// qa/features checks a whole screen through URLs, a scenario does what a
// person testing by hand does: opens the page from the menu, clicks, types,
// and checks what changed on screen and in the URL.
//
//   import { scenario } from '../../../lib/scenario.mjs';
//   await scenario(import.meta.url, SPEC, async (f) => {
//     const c = await f.signIn(); const key = await f.key();
//     const t = await f.desk('/traces');          // opens the page (desktop, dark)
//     await t.type('Search', 'GET /api/cart');    // input found by placeholder or label
//     await t.click('Errors only');               // button/link/tab found by its text
//     await t.see('TimeoutError');                // waits for the text in the main area
//     t.expectUrl(/errors=true/);
//     await t.shot('filtro-erros', { selector: '#main table' }, 'Errors only');
//   });
//
// Every check lands in the scenario's README.md (generated) and results/.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, sleep } from '../../../lib/oop.mjs';
import { goto } from '../../../lib/ui.mjs';
import { Feature } from '../../features/lib/qa.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export { CFG, sleep };

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const has = (t, e) => (e instanceof RegExp ? e.test(t) : t.toLowerCase().includes(String(e).toLowerCase()));

/** Runs one scenario: SPEC is the desk test (title, objetivo = goal, pre = preconditions, passos = steps,
 *  entrada = input, esperado = expected); the keys stay as qa/features/lib/qa.mjs reads them. */
export async function scenario(metaUrl, spec, fn) {
  const f = new Feature(metaUrl, { ...spec, root: ROOT });
  f.desk = (path, opts) => desk(f, path, opts);
  await f.run(fn);
}

/** Opens a portal page the way a person does and returns the hand-test helpers. */
export async function desk(f, path, { theme = 'kanagawa', mobile = false } = {}) {
  const { page, state } = await f.browser();
  const main = () => page.evaluate(() => (document.querySelector('#main') || document.body).innerText).catch(() => '');
  const settle = () => page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"], #main .skeleton'), { timeout: 30000 }).catch(() => {});
  const t = {
    page, state,
    async open(p, o = {}) {
      await page.setViewport(o.mobile ?? mobile ? PHONE : DESKTOP);
      state.errors.length = 0; state.failed.length = 0;
      const th = o.theme || theme;
      const t0 = Date.now();
      await goto(page, `${CFG.url}${p}${p.includes('?') ? '&' : '?'}theme=${th}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch((e) => f.info('navigation', e.message));
      await settle();
      await sleep(800);
      const ms = Date.now() - t0;
      f.uxc(`open ${p.split('?')[0]}: usable in < 5 s`, ms < 5000, `${(ms / 1000).toFixed(1)} s`);
      return t;
    },
    text: main,
    url: () => new URL(page.url()),
    /** Waits until every text is in the main area; a ui check. */
    async see(want, { timeout = 30000, label } = {}) {
      const all = [].concat(want);
      const end = Date.now() + timeout; let tx = await main();
      while (!all.every((w) => has(tx, w)) && Date.now() < end) { await sleep(600); tx = await main(); }
      const miss = all.filter((w) => !has(tx, w));
      return f.ui(label || `screen shows ${all.map(String).join(', ')}`, miss.length === 0, miss.length ? `missing ${miss.map(String).join(', ')}` : '');
    },
    /** The text must NOT be in the main area (after a filter, a delete...). */
    async notSee(want, { timeout = 15000, label } = {}) {
      const end = Date.now() + timeout; let tx = await main();
      while (has(tx, want) && Date.now() < end) { await sleep(600); tx = await main(); }
      return f.ui(label || `screen no longer shows ${String(want)}`, !has(tx, want), has(tx, want) ? 'still visible' : '');
    },
    /** Clicks the visible button, link, tab or menu item whose text starts with `text`. */
    async click(text, { within = 'body', exact = false, label } = {}) {
      const r = await page.evaluate((txt, w, ex) => {
        const root = document.querySelector(w) || document.body;
        const els = [...root.querySelectorAll('button, a, [role=button], [role=tab], [role=menuitem], [role=option], label, summary, th')].filter((b) => b.offsetParent !== null || b.getClientRects().length);
        const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
        const want = norm(txt);
        const el = els.find((b) => (ex ? norm(b.innerText) === want : norm(b.innerText).startsWith(want))) || els.find((b) => norm(b.getAttribute('aria-label') || b.title || '').startsWith(want));
        if (!el) return 'missing';
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return 'disabled';
        el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
      }, text, within, exact);
      await sleep(900); await settle();
      return f.ui(label || `click "${text}"`, r === 'ok', r === 'ok' ? '' : r === 'disabled' ? 'button disabled' : 'not found on screen');
    },
    /** Clicks the first table row (or element) containing `text`. */
    async clickRow(text, { selector = '#main tbody tr, #main [role=row], #main .clickable', label } = {}) {
      const r = await page.evaluate((txt, sel) => {
        const el = [...document.querySelectorAll(sel)].find((x) => x.innerText.toLowerCase().includes(txt.toLowerCase()));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        (el.querySelector('a') || el).click(); return true;
      }, text, selector);
      await sleep(1200); await settle();
      return f.ui(label || `open the row "${text}"`, r, r ? '' : 'row not found');
    },
    /** Types into the input found by placeholder, aria-label, name or CSS selector (clears it first). */
    async type(field, value, { enter = false, label } = {}) {
      const handle = await t.field(field);
      if (!handle) return f.ui(label || `type into "${field}"`, false, 'field not found');
      // Clears the field (Ctrl+A does not select in headless Chromium, so the old text stayed), waits
      // until it is empty like a person who looks before typing, then types. No retyping: a field that
      // drops keys is a defect the scenario must see (URL-backed filters did, issue in useParamState).
      const fill = async (delay) => {
        await handle.click();
        for (let i = 0; i < 10; i++) {
          await handle.evaluate((el) => el.select?.());
          await page.keyboard.press('Backspace');
          await sleep(150);
          if (await handle.evaluate((el) => !el.value).catch(() => true)) break;
        }
        await handle.type(String(value), { delay });
      };
      await fill(12);
      if (enter) await page.keyboard.press('Enter');
      await sleep(1000); await settle();
      return f.ui(label || `type "${String(value).slice(0, 60)}" into "${field}"`, true);
    },
    async field(field) {
      if (/^[#.[]|^(input|textarea|select)\b/.test(field)) return page.$(field);
      const id = await page.evaluate((fl) => {
        const l = fl.toLowerCase();
        const vis = (e) => e.offsetParent !== null;
        let el = [...document.querySelectorAll('input, textarea, select')].filter(vis).find((e) => [e.placeholder, e.getAttribute('aria-label'), e.name].some((x) => (x || '').toLowerCase().includes(l)));
        if (!el) {
          const lab = [...document.querySelectorAll('label')].filter(vis).find((x) => x.innerText.toLowerCase().includes(l));
          el = lab && (lab.control || lab.querySelector('input, textarea, select'));
        }
        if (!el) return null;
        el.dataset.qaField = '1'; return true;
      }, field);
      if (!id) return null;
      const h = await page.$('[data-qa-field="1"]');
      await page.evaluate(() => document.querySelectorAll('[data-qa-field]').forEach((e) => delete e.dataset.qaField));
      return h;
    },
    /** Picks an option (by visible text) in the <select> found like type(). */
    async select(field, optionText, { label } = {}) {
      const h = await t.field(field);
      if (!h) return f.ui(label || `choose "${optionText}" in "${field}"`, false, 'field not found');
      const ok = await h.evaluate((el, o) => {
        const opt = [...el.options].find((x) => x.text.toLowerCase().includes(o.toLowerCase()) || x.value === o);
        if (!opt) return false;
        // React tracks the value through the native setter: assigning el.value
        // directly does not reach its onChange.
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, opt.value);
        el.dispatchEvent(new Event('change', { bubbles: true })); return true;
      }, optionText);
      await sleep(900); await settle();
      return f.ui(label || `choose "${optionText}" in "${field}"`, ok, ok ? '' : 'option does not exist');
    },
    async press(key) { await page.keyboard.press(key); await sleep(700); },
    /** Number of rows of the first table in the main area (or of `selector`). */
    rows: (selector = '#main table tbody tr') => page.$$eval(selector, (xs) => xs.filter((x) => x.offsetParent !== null).length).catch(() => 0),
    expectUrl(re, label) { const u = page.url(); return f.ui(label || `URL contains ${re}`, re.test(decodeURIComponent(u)), decodeURIComponent(u).replace(CFG.url, '')); },
    async shot(name, target, caption) { return f.crop(page, name, target, caption); },
    /** End of a hand test: no JavaScript exception and no 5xx from the API while it ran. */
    clean(label = 'during the scenario') {
      const js = state.errors.filter((e) => e.startsWith('pageerror'));
      const f5 = state.failed.filter((x) => /^5\d\d/.test(x));
      f.ui(`${label}: no JavaScript exception`, js.length === 0, js.slice(0, 2).join(' | '));
      f.ui(`${label}: no 5xx from the API`, f5.length === 0, f5.slice(0, 3).join(' | '));
      f.uxc(`${label}: no console errors and no 4xx`, state.errors.length === 0 && state.failed.length === 0, [...state.errors, ...state.failed].slice(0, 3).join(' | '));
    },
  };
  return t.open(path, { theme, mobile });
}
