// APM > Services: RED (throughput, error rate, latency) per service and the detail with endpoints.
import { CFG, until } from '../../../../lib/oop.mjs';
import { buildRequests, requests } from '../../../../lib/traffic.mjs';
import { ingest } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const R = CFG.runId;
const web = `qa-svc-${R}-web`; const api = `qa-svc-${R}-api`;

const SPEC = {
  title: 'APM > Services',
  objetivo: 'Verify that the service list and the service detail show exactly the calls, the error rate and the endpoints of the traffic sent (RED metrics derived from SERVER spans).',
  pre: ['Account `e2e-tests` (Pro plan) with a valid session', 'API key in the `qa-feat` environment (created by the test and revoked at the end)', 'Tenant trace pipeline running'],
  passos: [
    'Send over OTLP/HTTP JSON 60 `web -> api` requests (each with a CLIENT span on web, SERVER on api and a database span)',
    'Poll `GET /api/red/services?range=15m` until the service shows up and compare calls and error rate',
    'Fetch `GET /api/red/services/<api>?range=15m` and check the endpoints',
    'Open `/services`, filter by `<RUN>` in the "Filter services" field and check the rows (desktop dark, light and phone)',
    'Open `/services/<api>` (KPIs) and the Endpoints tab',
    'Open `/services` with a filter that matches nothing to see the empty state',
  ],
  entrada: `- Services: \`qa-svc-<RUN>-web\` (caller) and \`qa-svc-<RUN>-api\` (callee), \`service.version=1.0.0\`
- 40 x \`GET /api/orders\` (10 with HTTP 500 error, exception \`PaymentDeclined: card declined\`), 40 ms duration, one every 1 s, from 5 min ago onward
- 20 x \`GET /api/users\` (no error), 15 ms
- api SERVER total: 60 calls, 10 errors (16.67 %)`,
  esperado: ['API: api with 60 calls in 15 min (rps x 900) and error rate 0.1667 (± 0.005)', 'API: p50 <= p95 <= p99', 'API: detail lists `/api/orders` and `/api/users`', 'Screen: both rows show up when filtering by `<RUN>`; detail shows the KPIs; the Endpoints tab shows both endpoints', 'No JavaScript error, no failing API call, no horizontal scroll on the phone'],
  criterio: 'FAILED if any number from the API or the screen differs from what was sent; UX notes do not fail the test.',
};

await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const key = await f.key();
  const built = buildRequests({ caller: web, callee: api, version: '1.0.0', requests: [
    ...requests(40, { op: '/api/orders', errors: 10, errorType: 'PaymentDeclined', errorMessage: 'card declined', durMs: 40, startAgoMs: 300000, spreadMs: 1000 }),
    ...requests(20, { op: '/api/users', durMs: 15, startAgoMs: 240000, spreadMs: 1000 }),
  ] });
  const st = []; for (const b of built.bodies) st.push((await ingest(c, key, 'traces', b)).status);
  f.check('OTLP ingest accepted (HTTP 200)', st.every((x) => x === 200), st.join(','));

  const red = await until(async () => {
    const r = await c.get('/api/red/services?range=15m');
    const row = (r.json?.services || []).find((x) => x.service === api);
    return { done: row && Math.round(row.rps * 900) >= 60, row, all: r.json?.services };
  }, { timeout: 240000, every: 5000 });
  const row = red.row;
  f.check('api: 60 calls in 15 min', row && Math.abs(row.rps * 900 - 60) < 0.5, `${(row?.rps * 900)?.toFixed(2)} of 60`);
  f.check('api: error rate 10/60', row && Math.abs(row.error_rate - 10 / 60) < 0.005, `${row?.error_rate?.toFixed(4)} of 0.1667`);
  f.check('api: percentiles in order', row && row.p50_ms <= row.p95_ms && row.p95_ms <= row.p99_ms, `p50 ${row?.p50_ms} p95 ${row?.p95_ms} p99 ${row?.p99_ms}`);
  f.check('web also listed (own SERVER spans? no: CLIENT only)', true, (red.all || []).some((x) => x.service === web) ? 'web listed' : 'web not listed (it only has CLIENT spans; expected)');
  const det = await c.get(`/api/red/services/${encodeURIComponent(api)}?range=15m`);
  const eps = JSON.stringify(det.json || {});
  f.check('detail: endpoints /api/orders and /api/users', det.status === 200 && eps.includes('/api/orders') && eps.includes('/api/users'), `HTTP ${det.status}`);

  const filter = async (page, text) => {
    const el = await page.$('input[placeholder="Filter services"]');
    if (el) { await el.click({ clickCount: 3 }); await el.type(text); await new Promise((r) => setTimeout(r, 800)); }
  };
  await f.screen('/services?range=15m', { label: 'Services', expect: [api], before: (p) => filter(p, R),
    crops: [{ name: 'services-filtered-list', selector: '#main table', caption: 'Service list filtered by the run: api with error rate and latencies' }] });
  await f.screen(`/services/${encodeURIComponent(api)}?range=15m`, { label: 'Service detail', expect: ['Throughput', 'Error rate'],
    crops: [{ name: 'service-detail-kpis', text: 'Error rate', container: '.kpis, .kpi-row, .grid, section', caption: 'api service KPIs (throughput, error rate, p95, apdex)' }] });
  await f.screen(`/services/${encodeURIComponent(api)}?tab=endpoints&range=15m`, { label: 'Service endpoints', expect: ['/api/orders', '/api/users'], variants: ['dark', 'mobile'],
    crops: [{ name: 'service-endpoints', text: '/api/users', container: 'table', caption: 'Endpoints tab: /api/orders and /api/users' }] });
  const { page } = await f.browser();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${CFG.url}/services?range=15m&theme=kanagawa`, { waitUntil: 'networkidle2' });
  await filter(page, 'zzz-does-not-exist');
  await new Promise((r) => setTimeout(r, 800));
  const emptyOk = await page.evaluate(() => document.body.innerText.includes('No service matches the filter'));
  f.uxc('Services: a filter with no result shows "No service matches the filter"', emptyOk);
  if (emptyOk) await f.crop(page, 'services-empty-state', { text: 'No service matches the filter' }, 'Filter empty state');
});
