// APM > Traces, scenario 03: clicking a trace with an error opens the detail with the id, the waterfall
// (web CLIENT, api SERVER, SELECT orders) and, on the api span, the recorded exception.
import { scenario, sleep } from '../../../lib/scenario.mjs';
import { name, requests, traffic, until } from '../../../lib/data.mjs';
import { waitTraces } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Traces: open a trace with an error and see the waterfall and the exception',
  objetivo: 'From the list to the detail in one click: the trace shows its id, the exact span tree and the exception on the span that failed, as in the New Relic/Datadog APM.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> api`: 1 x `GET /api/cart` with an error (`TimeoutError: upstream timeout`) and 4 without errors', 'Open `/traces?service=<api>&errors=true`', 'Click the row', 'Check URL `/traces/<id>`, the id and Copy on the line under the title, Spans 3, Services 2', 'Check the waterfall with `SELECT orders`', 'Click the api SERVER span and check the exception in Events'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 1 x `GET /api/cart` 250 ms with HTTP 500 and exception `TimeoutError: upstream timeout`\n- 4 x `GET /api/cart` 20 ms without errors\n- spans per trace: CLIENT (web), SERVER (api), `SELECT orders` (postgresql)',
  esperado: ['URL `/traces/<id of the trace with the error>`', 'Line under the title: `Trace <id>` and Copy button', 'Spans 3, Services 2, badge "2 errors" (the web CLIENT and the api SERVER have error status)', 'Waterfall with web, api and `SELECT orders`', 'api span panel: error badge, `exception.type=TimeoutError`, `upstream timeout`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const b = await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(1, { op: '/api/cart', errors: 1, durMs: 250, errorType: 'TimeoutError', errorMessage: 'upstream timeout', startAgoMs: 90000 }),
    ...requests(4, { op: '/api/cart', durMs: 20, startAgoMs: 80000, spreadMs: 1000 }),
  ] });
  const id = b.traceIds[0];
  const e = await waitTraces(c, api, 1, { errors: true });
  f.check('API: search lists the trace with the error', e.l[0]?.trace_id === id, `${e.l[0]?.trace_id || 'none'}`);
  // Issue #66: a trace listed in the search can answer 404 for ~30 s.
  const t0 = Date.now(); const first = await c.get(`/api/traces/${id}`);
  const ok = first.status === 200 ? { done: true } : await until(async () => { const r = await c.get(`/api/traces/${id}`); return { done: r.status === 200 }; }, { timeout: 180000, every: 3000 });
  const lag = Math.round((Date.now() - t0) / 1000);
  f.check('API: trace detail available', ok.done, `${lag} s`);
  const det = await c.get(`/api/traces/${id}`);
  f.check('API: detail summary with 2 error spans (web CLIENT and api SERVER, like the search)', det.json?.summary?.errors === 2 && e.l[0]?.errors === 2, `summary.errors=${det.json?.summary?.errors}, search errors=${e.l[0]?.errors}`);
  f.uxc('trace listed in the search opens right away (issue #66)', first.status === 200, first.status === 200 ? '' : `HTTP ${first.status} on the 1st attempt; opened after ${lag} s`);
  const t = await f.desk(`/traces?range=15m&service=${encodeURIComponent(api)}&errors=true`);
  await t.see(/\b1 traces\b/, { label: 'Errors only lists the trace with the error' });
  await t.clickRow('GET /api/cart');
  t.expectUrl(new RegExp(`/traces/${id}`));
  await t.see('Waterfall', { label: 'detail opens with the waterfall', timeout: 30000 });
  const meta = await t.page.$eval('#main .page-meta', (x) => x.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
  f.ui('line under the title: "Trace <id>" and Copy', meta.includes(id) && /Copy/.test(meta), meta);
  const hb = await t.page.$eval('#main .page-header .badge, #main h1 ~ .badge, #main .badge', (x) => x.innerText.trim()).catch(() => '');
  f.ui('error badge next to the title ("2 errors": CLIENT and SERVER failed)', /^2 errors$/i.test(hb), hb);
  const kpi = await t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#main .kpi')].map((k) => [k.querySelector('.kpi-label')?.textContent.trim(), k.querySelector('.kpi-value')?.textContent.trim()])));
  f.ui('KPIs: Spans 3 and Services 2', kpi.Spans === '3' && kpi.Services === '2', JSON.stringify(kpi));
  await t.see([web, api, 'SELECT orders'], { label: 'waterfall: web, api and SELECT orders' });
  await t.shot('waterfall', { text: 'Waterfall' }, 'Waterfall: web CLIENT, api SERVER, SELECT orders');
  const clicked = await t.page.evaluate((svc) => {
    const row = [...document.querySelectorAll('#main div[style*="cursor: pointer"]')].find((d) => d.innerText.includes(svc) && d.innerText.includes('GET /api/cart') && !d.innerText.includes('SELECT'));
    if (!row) return false; row.click(); return true;
  }, api);
  f.ui('click the api SERVER span', clicked);
  await sleep(800);
  await t.see(['Events', 'exception.type=TimeoutError', 'upstream timeout'], { label: 'span panel: TimeoutError exception event' });
  const badge = await t.page.$eval('#main aside .badge.error', (x) => x.innerText).catch(() => '');
  f.ui('span panel with error badge', /error/.test(badge), badge);
  await t.shot('span-excecao', { selector: '#main aside' }, 'api span with the TimeoutError exception');
  t.clean();
});
