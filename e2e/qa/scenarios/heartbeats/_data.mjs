// Heartbeats scenario helpers: ping with curl, a heartbeat's card and creation via the API.
import { execFileSync } from 'node:child_process';
import { CFG } from '../lib/scenario.mjs';
export { acceptDialogs } from '../overview/_data.mjs';

/** HTTP status of a curl (no key: the token in the URL is the credential). */
export const curl = (...a) => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', ...a], { encoding: 'utf8' });
export const pingUrl = (token) => `${CFG.url}/api/heartbeats/${token}/ping`;
/** Text of the card of heartbeat `name` and its curl. */
export const card = (page, name) => page.evaluate((n) => {
  const s = [...document.querySelectorAll('#main section.card, #main .card')].find((x) => x.innerText.includes(n) && x.querySelector('pre, code'));
  return s ? { text: s.innerText.replace(/\s+/g, ' '), curl: (s.querySelector('pre') || s.querySelector('code'))?.innerText || '' } : null;
}, name);
export async function createHeartbeat(f, c, name, slug, window_s = 60) {
  const r = await c.post('/api/alerts', { name, kind: 'heartbeat', op: '>', threshold: window_s, window_s, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { heartbeat: slug } });
  f.check('create the heartbeat via the API', [200, 201].includes(r.status) && r.json?.id, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (r.json?.id) f.onCleanup(() => c.del(`/api/alerts/${r.json.id}`));
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === r.json?.id);
  return { id: r.json?.id, token: hb?.token };
}
