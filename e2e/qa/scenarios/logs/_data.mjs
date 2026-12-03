// Local Logs/Metrics helpers: text of the embedded Grafana iframes and the 50 known lines.
import { sleep } from '../../../lib/oop.mjs';
export { sendLogs } from '../../features/logs/_data.mjs';

/** Text of every iframe on the page (embedded Grafana is same-origin). */
export async function frameText(page) {
  let t = '';
  for (const fr of page.frames().slice(1)) t += '\n' + await fr.evaluate(() => document.body?.innerText || '').catch(() => '');
  return t;
}

/** Waits for texts inside the iframe; a ui check. */
export async function seeFrame(f, page, want, { timeout = 45000, label } = {}) {
  const all = [].concat(want);
  const has = (t, w) => (w instanceof RegExp ? w.test(t) : t.toLowerCase().includes(String(w).toLowerCase()));
  const end = Date.now() + timeout; let tx = await frameText(page);
  while (!all.every((w) => has(tx, w)) && Date.now() < end) { await sleep(1000); tx = await frameText(page); }
  const miss = all.filter((w) => !has(tx, w));
  return f.ui(label || `embedded explorer shows ${all.map(String).join(', ')}`, miss.length === 0, miss.length ? `missing ${miss.map(String).join(', ')}` : '');
}

/** Decoded src of the explorer iframe. */
export const frameSrc = (page) => page.$eval('#main iframe', (e) => decodeURIComponent(e.src)).catch(() => '');

/** Waits for the 3 templates of the 50 lines in /api/logs/patterns (Flink job, up to 5 min). */
export async function waitPatterns(c, svc, { until }) {
  const r = await until(async () => {
    const x = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&limit=50`);
    const ps = x.json?.patterns || [];
    return { done: ps.reduce((n, p) => n + p.count, 0) >= 50, ps, summary: x.json?.summary };
  }, { timeout: 300000, every: 5000 });
  const ps = r.ps || [];
  return { ps, summary: r.summary, login: ps.find((p) => /logged in/.test(p.template)), pay: ps.find((p) => /payment/.test(p.template)), miss: ps.find((p) => /cache miss/.test(p.template)) };
}

/**
 * Larger screens open the portal's own (native) explorer by default; the
 * Native / Grafana switch of the page bar shows the embedded Grafana instead
 * (remembered per browser). Clicks "Grafana" and waits for its iframe.
 */
export async function showGrafana(t) {
  await t.click('Grafana', { within: '#main .segmented', exact: true, label: 'switch the explorer to Grafana' });
  await t.page.waitForSelector('#main iframe', { timeout: 15000 }).catch(() => {});
}

/** Types the service into the Log patterns search and checks the box kept every key (a dropped key hides the rows). */
export async function searchPatterns(f, t, svc) {
  await t.type('Search templates or services', svc);
  const got = await t.page.$eval('input[placeholder="Search templates or services"]', (e) => e.value).catch(() => '');
  f.ui('the search box keeps the typed service', got === svc, got === svc ? '' : `box shows "${got}"`);
}
