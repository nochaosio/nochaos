// Helpers for the Settings > Notifications scenarios: fill the "New channel" form,
// read the channel row, create/clean up channels through the API (fake but well-formed URLs).
import { randHex } from '../../lib/data.mjs';
export { acceptDialogs } from '../../overview/_data.mjs';

export const fakeSlack = () => `https://hooks.slack.com/services/TQAS${randHex(6).toUpperCase()}/BQAS${randHex(6).toUpperCase()}/${randHex(24)}`;
export const fakeDiscord = () => `https://discord.com/api/webhooks/${Date.now()}${Math.floor(Math.random() * 1000)}/qa-s-${randHex(40)}`;

/** Fills in the "New channel" form on the page. */
export async function fill(t, { kind, name, url, severity, env }) {
  if (kind) await t.select('#main form select', kind, { label: `pick "${kind}" in "Service"` });
  await t.type('Name', name, { label: `type the name "${name}"` });
  await t.type('Webhook URL', url, { label: `type the URL ${url.replace(/[0-9a-f]{12,}/g, '…')}` });
  if (severity) await t.select('Alerts to send', severity);
  if (env) await t.select('Environment', env);
}
export const submit = (t) => t.click('Add channel and send a test', { within: '#main form' });
export const formError = (t) => t.page.$eval('#main .form-error', (e) => e.innerText).catch(() => '');
export const notice = (t) => t.page.$eval('#main .banner', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
export const row = (t, name) => t.page.evaluate((n) => [...document.querySelectorAll('#main table tbody tr')].find((r) => r.innerText.includes(n))?.innerText.replace(/\s+/g, ' ') || '', name);
export const rowClick = (t, name, text) => t.page.evaluate((n, x) => { const r = [...document.querySelectorAll('#main table tbody tr')].find((e) => e.innerText.includes(n)); const b = r && [...r.querySelectorAll('button')].find((e) => e.innerText.trim().startsWith(x) || (e.getAttribute('aria-label') || '').startsWith(x)); b?.click(); return !!b; }, name, text);
export const channels = async (c) => (await c.get('/api/notification-channels')).json || [];
/** At the end, cleans up any channel with this name. */
export const cleanupByName = (f, c, name) => f.onCleanup(async () => { for (const ch of await channels(c)) if (ch.name === name) await c.del(`/api/notification-channels/${ch.id}`); });
