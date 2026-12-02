// Home > Overview: current numbers (throughput, error, p95, apdex), active services, stack health.
import { CFG, ingest, ndjson, otlpLogs, until } from '../../../lib/oop.mjs';
import { Feature } from '../lib/qa.mjs';
import { send, requests } from '../apm/_send.mjs';

const svc = `qa-ov-${CFG.runId}`;
const SPEC = {
  title: 'Home > Overview',
  objetivo: 'Verify that the Overview reflects the traffic sent (service in service health, throughput > 0), that component health shows no "down", and that the page works in all three formats.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send 40 requests (10 errors = 25 %), 6 logs and 3 events', 'Query `/api/red/services`, `/api/red/overview`, `/api/insights`, `/api/health`', 'Open `/` (dark, light, phone), crop KPIs, "Service health" and "Stack health"', 'Open `/?env=qa-vazio` (empty state)'],
  entrada: '- `qa-ov-<RUN>-web` -> `qa-ov-<RUN>`, 40 x `GET /api/orders`, 10 with errors',
  esperado: ['Service RED: 40 calls, 25 %', 'overview with rps > 0', 'health with no component down', 'Overview lists the service'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: `${svc}-web`, callee: svc, requests: requests(40, { errors: 10 }) });
  f.check('logs accepted', (await ingest(c, key, 'logs', otlpLogs({ 'service.name': svc }, Array.from({ length: 6 }, (_, i) => ({ body: `${svc} payment failed ${i}`, severity: 'ERROR' }))))).status === 200);
  f.check('events accepted', (await ingest(c, key, 'events', ndjson([1, 2, 3].map((n) => ({ event_type: 'qa.overview', svc, n }))))).status === 200);
  const red = await until(async () => { const r = await c.get('/api/red/services?range=15m'); const row = (r.json?.services || []).find((x) => x.service === svc); return { done: row && Math.round(row.rps * 900) >= 40, row }; }, { timeout: 240000, every: 5000 });
  f.check('RED: 40 calls, 25 % errors', red.row && Math.abs(red.row.rps * 900 - 40) < 0.5 && Math.abs(red.row.error_rate - 0.25) < 0.005, `${(red.row?.rps * 900)?.toFixed(1)} / ${red.row?.error_rate}`);
  const ov = await c.get('/api/red/overview?range=15m');
  f.check('overview with rps > 0', ov.status === 200 && ov.json?.current?.rps > 0, JSON.stringify(ov.json?.current || {}).slice(0, 160));
  f.check('insights responds', (await c.get('/api/insights')).status === 200);
  const h = await c.get('/api/health');
  const comps = (h.json?.components || []).map((x) => `${x.component}=${x.status}`);
  f.check('health: no component down', h.status === 200 && (h.json?.components || []).every((x) => x.status !== 'down'), comps.join(' '));
  await f.screen('/?range=15m', { label: 'Overview', expect: [svc, /Throughput/i],
    crops: [{ name: 'overview-kpis', text: 'Active services', container: '.kpis, .grid', caption: 'Overview KPIs' }, { name: 'overview-service-health', text: 'Service health', caption: 'Service health (includes the run service)' }, { name: 'overview-stack-health', text: 'Stack health', caption: 'Tenant stack health' }, { name: 'overview-ingestion', text: 'Data ingestion', caption: 'Data ingestion' }] });
  await f.emptyState('/?range=15m&env=qa-vazio', { label: 'Overview in an environment with no data', want: /no |—|0/i, crop: { name: 'overview-empty', text: 'Throughput', caption: 'Overview filtered by an environment with no data' } });
});
