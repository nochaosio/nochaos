// APM > Service map: edges between services (L1 map and call graph).
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { send, requests } from '../_send.mjs';

const R = CFG.runId;
const web = `qa-map-${R}-web`; const api = `qa-map-${R}-api`;
const SPEC = {
  title: 'APM > Service map',
  objetivo: 'Verify that the service map draws the web -> api edge (and the database) and that the call graph counts exactly the paired CLIENT/SERVER calls and errors.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment'],
  passos: ['Send 50 `web -> api` requests (8 with an error) with a PostgreSQL database span, timestamped from 4 min ago until now', 'Control: 20 `qa-map2-<RUN>-web -> -api` requests with the current time', 'Poll `GET /api/servicemap?range=1h` until web and api show up', 'Fetch `GET /api/servicegraph?range=15m` and the web -> api edge', 'Fetch `GET /api/servicegraph/edge` (edge detail)', 'Open `/service-map` (dark, light, phone) and crop the map', 'Open `/service-map?env=qa-vazio` for the empty state'],
  entrada: '- `qa-map-<RUN>-web` -> `qa-map-<RUN>-api`, 50 x `GET /api/orders`, 8 with HTTP 500, 30 ms, from 4 min ago onward\n- Each request: CLIENT on web, SERVER on api, CLIENT `SELECT orders` (db.system.name=postgresql)',
  esperado: ['Map with web and api', 'Edge web -> api with 50 calls and 8 errors', 'Edge detail HTTP 200', 'Screen shows the api name; empty state explained'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: web, callee: api, requests: requests(50, { op: '/api/orders', errors: 8, durMs: 30, startAgoMs: 240000, spreadMs: 1000 }) });
  // Control: the same traffic timestamped "now" (like an SDK that exports right away).
  const web2 = `qa-map2-${R}-web`; const api2 = `qa-map2-${R}-api`;
  await send(f, c, key, { caller: web2, callee: api2, requests: requests(20, { op: '/api/orders', durMs: 30, startAgoMs: 3000, spreadMs: 100 }) }, 'control (current time)');
  const sm = await until(async () => { const r = await c.get('/api/servicemap?range=1h'); const t = JSON.stringify(r.json || {}); return { done: t.includes(api) && t.includes(web), r }; }, { timeout: 240000, every: 5000 });
  f.check('servicemap: web and api present (spans from 4 min ago)', sm.done, sm.done ? 'present' : `missing after 4 min; ${(sm.r?.json?.edges || []).length} edges in the map`);
  const ctl = JSON.stringify((await c.get('/api/servicemap?range=1h')).json || {});
  f.check('servicemap: control with the current time present', ctl.includes(web2) && ctl.includes(api2), ctl.includes(api2) ? 'present' : 'missing');
  if (!sm.done && ctl.includes(api2)) f.bug({ sev: 'medium', title: 'Service map (/api/servicemap, Jaeger dependencies) ignores spans that arrive timestamped more than ~1 min ago', detail: 'Spans timestamped 4 min ago show up in Services, Traces and the call graph (/api/servicegraph), but never become an edge in the map; the same traffic with the current time shows up. Delayed export (batching, collector retry, Kafka backlog after an outage) disappears from the map.' });
  const sg = await until(async () => { const r = await c.get('/api/servicegraph?range=15m'); const e = (r.json?.edges || []).find((x) => x.source === web && x.target === api); return { done: e && e.calls >= 50, e }; }, { timeout: 240000, every: 5000 });
  f.check('servicegraph: edge web -> api with 50 calls', sg.e?.calls === 50, `${sg.e?.calls} of 50`);
  f.check('servicegraph: 8 errors on the edge', sg.e?.errors === 8, `${sg.e?.errors} of 8`);
  const db = (sg.r?.json?.edges || []);
  const ed = await c.get(`/api/servicegraph/edge?range=15m&source=${encodeURIComponent(web)}&target=${encodeURIComponent(api)}`);
  f.check('edge detail responds', ed.status === 200, `HTTP ${ed.status} ${ed.text.slice(0, 120)}`);
  await f.screen(`/service-map?range=15m`, { label: 'Service map', expect: [/Service map/i],
    crops: [{ name: 'service-map-kpis', text: 'Unhealthy services', container: '.kpis, .grid', caption: 'Map KPIs (services, requests, error rate)' }, { name: 'service-map-graph', selector: '#main svg, #main canvas', caption: 'Dependency map' }] });
  // Focus on the run's service: the side list/table of the map.
  await f.screen(`/service-map?range=15m&service=${encodeURIComponent(api)}`, { label: 'Service map focused on api', expect: [api], variants: ['dark'],
    crops: [{ name: 'service-map-api', text: api, caption: `Map focused on ${api}` }] });
  await f.emptyState('/service-map?range=15m&env=qa-vazio', { label: 'Service map with no data', want: /No service dependencies/i, crop: { name: 'service-map-empty', text: 'No service dependencies', caption: 'Map empty state' } });
});
