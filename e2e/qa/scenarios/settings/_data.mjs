// Helpers for the Settings scenarios (local to the area so it does not compete with lib/data.mjs).
import { CFG, sleep } from '../../../lib/oop.mjs';

export const RUN = CFG.runId;
/** Own environment of the keys/environments scenarios: qa-s-env-<RUN> (cleanup.mjs deletes it). */
export const envName = (suffix = '') => `qa-s-env-${RUN}${suffix ? `-${suffix}` : ''}`.slice(0, 32);

/**
 * Picks an option in a React-controlled <select>. t.select() does el.value = x,
 * which React's value tracker swallows (onChange does not fire); here we use the
 * prototype setter, like a person changing the option.
 * `match(select)` in the browser returns true for the right select.
 */
export async function reactSelect(f, page, { css = 'select', within = '#main', has, value, label }) {
  const ok = await page.evaluate((w, css, has, value) => {
    const root = document.querySelector(w) || document.body;
    const s = [...root.querySelectorAll(css)].filter((x) => x.offsetParent !== null)
      .find((x) => [...x.options].some((o) => !has || o.text.includes(has)) && [...x.options].some((o) => o.value === value || o.text.startsWith(value)));
    if (!s) return false;
    const opt = [...s.options].find((o) => o.value === value) || [...s.options].find((o) => o.text.startsWith(value));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, opt.value);
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, within, css, has || '', value);
  await sleep(900);
  return f.ui(label || `pick "${value}"`, ok, ok ? '' : 'select or option not found');
}

/** Clicks a button inside the table row that contains `rowText` (by text or title). */
export async function clickInRow(f, page, rowText, button, { label, dialog = true } = {}) {
  if (dialog) page.once('dialog', (d) => d.accept().catch(() => {}));
  const r = await page.evaluate((rt, b) => {
    const tr = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(rt));
    if (!tr) return 'row not found';
    const el = [...tr.querySelectorAll('button, a')].find((x) => x.innerText.trim().startsWith(b) || (x.title || '').startsWith(b));
    if (!el) return 'button not found';
    if (el.disabled) return `disabled (${el.title || ''})`;
    el.click(); return 'ok';
  }, rowText, button);
  await sleep(1800);
  return f.ui(label || `click "${button}" on row ${rowText}`, r === 'ok', r === 'ok' ? '' : r);
}

/** State (disabled, title) of the row button. */
export function rowButton(page, rowText, button) {
  return page.evaluate((rt, b) => {
    const tr = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(rt));
    const el = tr && [...tr.querySelectorAll('button, a')].find((x) => x.innerText.trim().startsWith(b) || (x.title || '').startsWith(b));
    return el ? { disabled: !!el.disabled, title: el.title || '' } : null;
  }, rowText, button);
}

/** State of a main-area button, found by its text. */
export function buttonState(page, text, within = '#main') {
  return page.evaluate((t, w) => {
    const el = [...(document.querySelector(w) || document.body).querySelectorAll('button')].find((b) => b.innerText.trim().toLowerCase().startsWith(t.toLowerCase()));
    return el ? { disabled: !!el.disabled, title: el.title || '' } : null;
  }, text, within);
}

/** Current privacy policy, restored at the end of the scenario (it applies to the whole account). */
export async function keepPrivacy(f, c) {
  const original = (await c.get('/api/privacy')).json;
  f.onCleanup(async () => {
    // Restores the previous policy, removing only what carries the RUN (another scenario may have saved in between).
    const now = (await c.get('/api/privacy')).json || original;
    const rules = now.rules.filter((r) => !r.name.includes(RUN.toLowerCase()) && !r.name.startsWith('qa_s_'));
    const drop = (now.drop_keys || []).filter((k) => !k.includes(RUN.toLowerCase()) && !k.startsWith('qa.s.'));
    await c.put('/api/privacy', { rules: rules.length ? rules : original.rules, drop_keys: drop });
  });
  return original;
}

/** Text of the header Tip (lightbulb): the long page subtitle lives in it. */
export async function tipText(page, label) {
  await page.evaluate((l) => document.querySelector(`#main button[aria-label="${l}"]`)?.click(), label);
  await sleep(500);
  const tx = await page.evaluate(() => [...document.querySelectorAll('.tip-body')].map((x) => x.innerText).join('\n'));
  await page.keyboard.press('Escape'); await sleep(300);
  await page.evaluate((l) => { const b = document.querySelector(`#main button[aria-label="${l}"]`); if (document.querySelector('.tip-body')) b?.click(); }, label);
  return tx;
}
