// Synthetics helpers: probes and modules created via the API with guaranteed cleanup,
// waiting for the scheduler's checks and clicks inside a table row.
import { until } from '../../../lib/oop.mjs';

// Stable public target that answers 200 (the portal). /api/healthz answers 404 from outside.
export const OK_URL = 'https://nochaos.io/';

/** Creates a probe via the API and schedules its removal (and of the alerts on it). */
export async function apiProbe(f, c, body) {
  const r = await c.post('/api/probes', { module: 'http_2xx', interval_s: 60, timeout_s: 10, enabled: true, ...body });
  f.check(`probe "${body.name.replace(/^qa-s-[^-]+-/, '')}" created via the API (201)`, r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (r.json?.id) cleanupProbe(f, c, r.json.id);
  return r.json || {};
}

/** Removes the probe (and the alerts on it) at the end. */
export function cleanupProbe(f, c, id) {
  f.onCleanup(async () => {
    for (const a of (await c.get('/api/alerts')).json || []) if (a.config?.probe === id) await c.del(`/api/alerts/${a.id}`);
    await c.del(`/api/probes/${id}`);
  });
}

/** Finds the probe by name in the API list. */
export async function findProbe(c, name) {
  return ((await c.get('/api/probes')).json?.probes || []).find((p) => p.name === name);
}

/** Waits until cond(probe) (probe from the /api/probes list). */
export async function waitProbe(c, name, cond, { timeout = 200000 } = {}) {
  const r = await until(async () => { const p = await findProbe(c, name); return { done: !!p && cond(p), p }; }, { timeout, every: 5000 });
  return r.p;
}

export async function apiModule(f, c, body) {
  const r = await c.post('/api/probe-modules', body);
  f.check(`module "${body.name.replace(/^qa-s-[^-]+-/, '')}" created via the API (201)`, r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (r.json?.id) f.onCleanup(() => c.del(`/api/probe-modules/${r.json.id}`));
  return r.json || {};
}
export const findModule = async (c, name) => ((await c.get('/api/probe-modules')).json || []).find((m) => m.name === name);

/** Clicks the button (by title or text) of the row that contains `text`. */
export async function clickInRow(f, page, text, button, { label } = {}) {
  const r = await page.evaluate((txt, b) => {
    const row = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(txt));
    if (!row) return 'row not found';
    const el = [...row.querySelectorAll('button, a')].find((x) => (x.title || '').startsWith(b) || x.innerText.trim().startsWith(b));
    if (!el) return 'button not found';
    if (el.disabled) return 'disabled';
    el.click(); return 'ok';
  }, text, button);
  await new Promise((x) => setTimeout(x, 1500));
  return f.ui(label || `click "${button}" in the row`, r === 'ok', r === 'ok' ? '' : r);
}

/** State of a row button: { exists, disabled, title }. */
export function rowButton(page, text, button) {
  return page.evaluate((txt, b) => {
    const row = [...document.querySelectorAll('#main tbody tr')].find((x) => x.innerText.includes(txt));
    const el = row && [...row.querySelectorAll('button, a')].find((x) => (x.title || '').startsWith(b) || x.innerText.trim().startsWith(b));
    return el ? { exists: true, disabled: el.disabled, title: el.title } : { exists: false };
  }, text, button);
}

/** Accepts the page's window.confirm() dialogs. */
export function acceptDialogs(page) {
  const msgs = [];
  page.on('dialog', async (d) => { msgs.push(d.message()); await d.accept(); });
  return msgs;
}
