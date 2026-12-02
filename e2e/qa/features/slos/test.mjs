// Reliability > SLOs: availability and latency, error budget, burn rate, editing.
import { CFG, until } from '../../../lib/oop.mjs';
import { Feature } from '../lib/qa.mjs';
import { send, requests } from '../apm/_send.mjs';

const svc = `qa-slo-${CFG.runId}`;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const SPEC = {
  title: 'Reliability > SLOs',
  objetivo: 'Verify availability and latency SLOs over known traffic: good/bad/total, SLI, budget consumed, burn rates, validations, editing and deletion, and how the screen presents an exhausted budget.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`', 'Per-minute SLI Flink job running'],
  passos: ['Send 200 requests `GET /api/cart` (10 errors, 30 at 400 ms, the rest at 20 ms) 3 to 2 min ago', 'Validations: objective 1.5; latency threshold 333 ms; 3-day window', 'Preview until it counts 200', 'Create an availability SLO (99 %) and a latency SLO (90 % under 250 ms)', 'Check status; edit the objective to 90 %', 'Open `/slos`, `/slos/<id>`, `/slos/<id>/edit`, `/slos/new`', 'Delete both'],
  entrada: '- `qa-slo-<RUN>` (env qa-feat), operation `GET /api/cart`\n- Availability: objective 0.99, 7-day window\n- Latency: threshold 250 ms, objective 0.9',
  esperado: ['validations rejected with 400', 'preview total 200', 'availability 200/190/10, SLI 0.95, budget consumed 5x (remaining -4), state breaching, time to exhaustion 0', 'latency 170 of 200, SLI 0.85, remaining -0.5', 'objective 0.9 -> remaining 0.5', 'screen shows the 2 SLOs and a readable negative budget', 'DELETE -> 404 afterwards'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: `${svc}-web`, callee: svc, requests: requests(200, { op: '/api/cart', errors: 10, durMs: (i) => (i >= 170 ? 400 : 20), startAgoMs: 170000, spreadMs: 300 }) });
  const base = { description: 'qa/features', environment: 'qa-feat', service: svc, operation: 'GET /api/cart', objective: 0.99, window_days: 7 };
  const avail = { ...base, name: `qa-${svc} availability`, sli: 'availability' };
  const lat = { ...base, name: `qa-${svc} latency`, sli: 'latency', latency_threshold_ms: 250, objective: 0.9 };
  f.check('objective 1.5 rejected', (await c.post('/api/slos', { ...avail, objective: 1.5 })).status === 400);
  f.check('threshold 333 ms rejected (not a bucket bound)', (await c.post('/api/slos', { ...lat, latency_threshold_ms: 333 })).status === 400);
  f.check('3-day window rejected', (await c.post('/api/slos', { ...avail, window_days: 3 })).status === 400);
  const pv = await until(async () => { const r = await c.post('/api/slos/preview', avail); return { done: r.json?.status?.total >= 200, r }; }, { timeout: 300000, every: 5000 });
  f.check('preview counts 200', pv.r?.json?.status?.total === 200, `${pv.r?.json?.status?.total} of 200`);
  const ids = [];
  for (const d of [avail, lat]) {
    const r = await c.post('/api/slos', d);
    f.check(`create SLO ${d.sli}`, [200, 201].includes(r.status) && r.json?.id, `HTTP ${r.status} ${r.json?.error || ''}`);
    if (r.json?.id) { ids.push(r.json.id); f.onCleanup(() => c.del(`/api/slos/${r.json.id}`)); }
  }
  const [aId, lId] = ids;
  const get = async (id) => (await until(async () => { const r = await c.get(`/api/slos/${id}?range=1h`); return { done: r.json?.status?.total >= 200, j: r.json }; }, { timeout: 120000, every: 5000 })).j?.status || {};
  const A = await get(aId);
  f.check('availability: 200 / 190 / 10', A.total === 200 && A.good === 190 && A.bad === 10, `${A.total}/${A.good}/${A.bad}`);
  f.check('availability: SLI 0.95', near(A.sli, 0.95), A.sli);
  f.check('budget consumed 5x, remaining -4', near(A.budget_consumed, 5) && near(A.error_budget_remaining, -4), `${A.budget_consumed} / ${A.error_budget_remaining}`);
  f.check('state breaching', /breach|exhaust|violat|critical/i.test(A.state || ''), A.state);
  f.check('burn rates present; time to exhaustion 0', A.burn_rates && Object.keys(A.burn_rates).length > 0 && A.time_to_exhaustion_s === 0, `${JSON.stringify(A.burn_rates)} tte ${A.time_to_exhaustion_s}`);
  const L = await get(lId);
  f.check('latency: 170 of 200, SLI 0.85, remaining -0.5', L.total === 200 && L.good === 170 && near(L.sli, 0.85) && near(L.error_budget_remaining, -0.5), `${L.good}/${L.total} ${L.sli} ${L.error_budget_remaining}`);
  await f.screen('/slos?range=1h', { label: 'SLOs (list)', expect: [avail.name, lat.name], before: async (p) => { const el = await p.$('input[placeholder^="Filter by name"]'); if (el) await el.type(svc); },
    crops: [{ name: 'slos-list', selector: '#main table', caption: 'The 2 SLOs with SLI, budget and burn rate' }, { name: 'slos-kpis', text: 'Breaching or budget exhausted', container: '.kpis, .grid', caption: 'SLO KPIs' }] });
  const list = f.ux.find((u) => u.path.startsWith('/slos?'));
  await f.screen(`/slos/${aId}?range=1h`, { label: 'SLO detail (availability)', expect: [avail.name, /95/],
    crops: [{ name: 'slo-detail-kpis', text: 'Error budget remaining', container: '.kpis, .grid', caption: 'SLI 95 %, budget remaining -400 %' }, { name: 'slo-burn-rate', text: 'Multiwindow burn-rate alerts', caption: 'Multiwindow burn-rate alerts' }] });
  // Known issue: "-1092% left" on the budget. Here -4 (=-400 %): how does it show?
  const { page } = await f.browser();
  const shown = await page.evaluate(() => document.body.innerText.match(/-?\d[\d.,]*\s*%[^\n]{0,20}/g)?.slice(0, 8) || []);
  f.info('budget as shown on screen', shown.join(' | '));
  if (shown.some((s) => /-\d{3,}/.test(s))) f.bug({ sev: 'low', title: 'SLO: an exhausted budget shows as a large negative percentage ("-400% left")', known: 'production-readiness "-1092% left on the SLO budget"', detail: 'Confirmed: a budget of -4 is shown as -400 %. Better: "Budget exhausted (5x consumed)".' });
  await f.screen(`/slos/${lId}/edit`, { label: 'SLO editor', expect: [svc], variants: ['dark', 'mobile'], crops: [{ name: 'slo-editor', text: '1. Scope', caption: 'Latency SLO editor' }] });
  await f.screen('/slos/new', { label: 'New SLO', variants: ['dark'], crops: [] });
  const up = await c.put(`/api/slos/${aId}`, { ...avail, objective: 0.9 });
  f.check('edit objective to 0.9 (version 2)', up.status === 200 && up.json?.objective === 0.9 && up.json?.version === 2, `HTTP ${up.status} v${up.json?.version}`);
  const A2 = (await c.get(`/api/slos/${aId}?range=1h`)).json?.status || {};
  f.check('budget follows the new objective (0.5)', near(A2.error_budget_remaining, 0.5), A2.error_budget_remaining);
  for (const id of ids) f.check('delete SLO', [200, 204].includes((await c.del(`/api/slos/${id}`)).status));
  f.check('deleted SLO responds 404', (await c.get(`/api/slos/${aId}`)).status === 404);
  await f.emptyState('/slos?range=1h&env=qa-vazio', { label: 'SLOs filter with no results', want: /No SLO|No SLOs/i });
});
