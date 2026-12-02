// Helpers for the Data privacy scenarios: everything carries the RUN, and the policy goes back to what it was at the end (keepPrivacy).
import { CFG, sleep } from '../../../../lib/oop.mjs';
import { until, logs } from '../../lib/data.mjs';
import { reactSelect, clickInRow } from '../_data.mjs';

export const RUN = CFG.runId.toLowerCase();
export const rule = `qa_s_${RUN}`;
export const marker = (n = '1234') => `QAS${RUN}-${n}`;
export const pattern = `QAS${RUN}-[0-9]{4}`;
export const svc = `qa-s-${RUN}-privacidade`;

/** Adds a custom pattern through the form on the page. */
export async function addPattern(f, t, action) {
  await t.type('rule_name', rule);
  await t.type('Regular expression', pattern);
  await reactSelect(f, t.page, { css: 'form select', has: 'Hash', value: action, label: `action ${action}` });
  await t.click('Add pattern', { within: '#main' });
  await t.see([rule, 'You have unsaved changes.'], { label: 'new rule in the table and unsaved change warning' });
}

export async function save(f, t) {
  await t.click('Save changes', { within: '#main' });
  await t.see('Saved. New data is protected within seconds.');
}

/** Reads "Try it" after typing `text`. */
export async function tryIt(t, text) {
  const ta = await t.page.$('#main textarea');
  await ta.click(); await t.page.keyboard.down('Control'); await t.page.keyboard.press('a'); await t.page.keyboard.up('Control'); await t.page.keyboard.press('Backspace');
  await ta.type(text, { delay: 5 });
  await sleep(1500);
  return t.page.evaluate(() => document.querySelector('#main textarea').parentElement.querySelector('.cond')?.innerText || '');
}

/**
 * Sends the log until the policy takes effect (it propagates in seconds) and returns the last stored row
 * of the current batch. `tag` tells each send apart.
 */
export async function sendUntil(f, c, key, { body, attrs = {}, ok, timeout = 180000 }) {
  let i = 0; const t0 = Date.now();
  const r = await until(async () => {
    i += 1;
    const tag = `qa-s-${RUN}-env${i}`;
    await logs(f, c, key, { 'service.name': svc }, [{ body: `${tag} ${body}`, attrs }], `log ${i}`);
    await sleep(8000);
    const rows = await c.logsql(`_time:10m "${tag}"`);
    return { done: rows[0] && ok(rows[0]), row: rows[0], i };
  }, { timeout, every: 4000 });
  return { ...r, secs: Math.round((Date.now() - t0) / 1000) };
}

export async function removeRuleViaUI(f, t) {
  await clickInRow(f, t.page, rule, 'Remove', { dialog: false, label: 'remove the rule with the trash button' });
  await save(f, t);
}
