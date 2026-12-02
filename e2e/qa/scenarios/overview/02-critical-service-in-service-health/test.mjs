// Overview, scenario 02: a service with 100 % errors shows up as critical in the health strip and
// in the "Service health" card; clicking the row leads to the service detail.
import { scenario } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../lib/data.mjs';

const web = name('erp'); const api = name('faturamento');
const healthOf = (r) => (r.error_rate >= 0.05 || (r.apdex > 0 && r.apdex < 0.7) ? 'error' : r.error_rate >= 0.01 || (r.apdex > 0 && r.apdex < 0.85) ? 'warn' : 'ok');
await scenario(import.meta.url, {
  title: 'Overview: critical service in service health',
  objetivo: 'Whoever is on call opens the Overview and sees the broken service right away: the count of critical services in the health strip, the service at the top of "Service health" (worst error rate first) and one click to the detail (drill-down).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 80 requests `erp -> faturamento`, all with an error', 'Wait for faturamento in RED', 'Open `/?env=qa-scn&range=15m`', 'Compare the healthy/degraded/critical counters with the classification of the API services (`/api/red/services`)', 'Check faturamento in the "Service health" card with 100%', 'Click the faturamento row'],
  entrada: '- `qa-s-<RUN>-faturamento`: 80 x `POST /faturas`, 100 % HTTP 500 (`InvoiceError: sefaz offline`)\n- Portal health rule: errors >= 5 % or Apdex < 0.7 = critical; >= 1 % or Apdex < 0.85 = degraded',
  esperado: ['RED: faturamento with error_rate 1', 'Health strip counters equal to the API ones', 'faturamento listed in "Service health" with 100%', 'Click leads to `/services/qa-s-<RUN>-faturamento?range=15m&env=qa-scn`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(80, { op: '/faturas', method: 'POST', errors: 80, errorType: 'InvoiceError', errorMessage: 'sefaz offline', durMs: 45, startAgoMs: 120000, spreadMs: 800 }) });
  const w = await waitService(c, api, { calls: 80 });
  f.check('RED: faturamento with 80 calls and 100 % errors', w.done && w.s.error_rate === 1, `${w.n} calls, error ${w.s?.error_rate}`);
  const t = await f.desk('/?env=qa-scn&range=15m');
  await t.see('Service health');
  const svcs = (await c.get('/api/red/services?range=15m&env=qa-scn')).json?.services || [];
  const want = { ok: 0, warn: 0, error: 0 };
  for (const s of svcs) want[healthOf(s)]++;
  const stats = await t.page.$$eval('#main .health-stat', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim())).catch(() => []);
  const got = Object.fromEntries(stats.map((s) => s.match(/^(\d+) (healthy|degraded|critical)/)).filter(Boolean).map(([, n, k]) => [{ healthy: 'ok', degraded: 'warn', critical: 'error' }[k], Number(n)]));
  f.info('health strip', `${stats.join(' | ')} / API ${JSON.stringify(want)}`);
  f.ui('"critical" counter equals the API (and >= 1)', got.error === want.error && want.error >= 1, `screen ${got.error} / API ${want.error}`);
  f.ui('healthy and degraded counters equal the API', got.ok === want.ok && got.warn === want.warn, `screen ${got.ok}/${got.warn} / API ${want.ok}/${want.warn}`);
  const headline = await t.page.$eval('#main .health-headline', (e) => e.innerText).catch(() => '');
  f.ui('headline mentions a critical service', /critical/i.test(headline), headline);
  await t.shot('faixa-saude', { selector: '#main .health-strip' }, 'Health strip with the critical services');
  const top = [...svcs].sort((a, b) => b.error_rate - a.error_rate || b.rps - a.rps).slice(0, 6).map((s) => s.service);
  f.check('API: faturamento among the 6 worst (the card shows 6)', top.includes(api), top.join(', '));
  const row = await t.page.evaluate((s) => [...document.querySelectorAll('#main table tbody tr')].find((r) => r.innerText.includes(s))?.innerText.replace(/\s+/g, ' ') || '', api);
  f.ui('"Service health" lists faturamento with 100%', row.includes('100%'), row);
  await t.shot('service-health', { text: 'Service health' }, 'Service health: faturamento with 100% errors');
  await t.clickRow(api);
  t.expectUrl(new RegExp(`/services/${api}\\?.*env=qa-scn`));
  await t.see(['Requests', 'POST /faturas'], { label: 'faturamento detail opens with the endpoint' });
  t.clean();
});
