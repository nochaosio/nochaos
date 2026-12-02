// Alerts scenario helpers: APM error-rate rule, wait for a state,
// reading the editor summary and button state.
import { until } from '../lib/data.mjs';
export { acceptDialogs } from '../overview/_data.mjs';

export const apmRule = (name, service, threshold, extra = {}) => ({ name, kind: 'apm', op: '>', threshold, window_s: 900, for_s: 0, severity: 'warning', environment: '', enabled: true, config: { service, metric: 'error_rate' }, ...extra });

export async function createRule(f, c, body, label = 'create the rule via the API') {
  const r = await c.post('/api/alerts', body);
  const id = r.json?.id;
  f.check(label, [200, 201].includes(r.status) && !!id, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (id) f.onCleanup(() => c.del(`/api/alerts/${id}`));
  return id;
}

export const waitState = (c, id, state, timeout = 240000) => until(async () => {
  const r = await c.get(`/api/alerts/${id}`);
  return { done: r.json?.status?.state === state, st: r.json?.status, rule: r.json };
}, { timeout, every: 5000 });

/** Text of the editor's Summary card. */
export const summary = (page) => page.evaluate(() => [...document.querySelectorAll('#main section, #main .card')].find((s) => /^\s*Summary/.test(s.innerText))?.innerText.replace(/\s+/g, ' ') || '');
/** Is the button whose text starts with `text` disabled? (null if it does not exist) */
export const disabled = (page, text) => page.evaluate((t) => { const b = [...document.querySelectorAll('#main button')].find((x) => x.innerText.trim().startsWith(t)); return b ? b.disabled : null; }, text);
