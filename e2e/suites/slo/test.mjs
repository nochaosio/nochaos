import { CFG, Suite, apiKey, signIn, until } from '../../lib/oop.mjs';
import { requests, sendRequests } from '../../lib/traffic.mjs';
import { browser } from '../../lib/ui.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

await new Suite('slo').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const svc = `slo-${CFG.runId}`;
  // 200 SERVER spans of GET /api/cart two to three minutes ago (complete
  // minutes): 10 fail; 30 take 400 ms, the rest 20 ms.
  const t = await sendRequests(c, key, { caller: `${svc}-web`, callee: svc, requests: requests(200, { op: '/api/cart', errors: 10, durMs: (i) => (i >= 170 ? 400 : 20), startAgoMs: 170000, spreadMs: 300 }) });
  s.check('traffic accepted', t.ok, t.statuses.join(','));

  const base = { description: 'nochaos-e2e', environment: CFG.environment, service: svc, operation: 'GET /api/cart', objective: 0.99, window_days: 7 };
  const avail = { ...base, name: `${svc} availability`, sli: 'availability' };
  const lat = { ...base, name: `${svc} latency`, sli: 'latency', latency_threshold_ms: 250, objective: 0.9 };

  const bad = await c.post('/api/slos', { ...avail, objective: 1.5 });
  s.check('objective outside (0.5, 1) refused', bad.status === 400, bad.json?.error);
  const badT = await c.post('/api/slos', { ...lat, latency_threshold_ms: 333 });
  s.check('latency threshold off the histogram bounds refused', badT.status === 400, badT.json?.error);
  const badW = await c.post('/api/slos', { ...avail, window_days: 3 });
  s.check('window outside 7/14/28/30 refused', badW.status === 400, badW.json?.error);

  const pv = !CFG.stream ? {} : await until(async () => {
    const r = await c.post('/api/slos/preview', avail);
    return { done: r.json?.status?.total >= 200, r };
  }, { timeout: 240000, every: 5000 });
  s.checkStream('preview counts every request', pv.r?.json?.status?.total === 200, `${pv.r?.json?.status?.total} of 200 ${pv.r?.json?.error || ''}`);

  const ids = [];
  for (const def of [avail, lat]) {
    const r = await c.post('/api/slos', def);
    s.check(`create ${def.sli} SLO`, [200, 201].includes(r.status) && r.json?.id, `HTTP ${r.status} ${r.json?.error || ''}`);
    if (r.json?.id) { ids.push(r.json.id); s.onCleanup(() => c.del(`/api/slos/${r.json.id}`)); }
  }
  const [aId, lId] = ids;
  const get = async (id) => !CFG.stream ? {} : until(async () => {
    const r = await c.get(`/api/slos/${id}?range=1h`);
    return { done: r.json?.status?.total >= 200, j: r.json };
  }, { timeout: 120000, every: 5000 });

  const A = (await get(aId)).j?.status || {};
  s.checkStream('availability: total/good/bad', A.total === 200 && A.good === 190 && A.bad === 10, `${A.total}/${A.good}/${A.bad} of 200/190/10`);
  s.checkStream('availability: SLI = 0.95', near(A.sli, 0.95), A.sli);
  // Budget 1 % of 200 = 2 bad allowed; 10 bad -> consumed 5x, remaining -4.
  s.checkStream('availability: budget consumed 5x (remaining -4)', near(A.budget_consumed, 5, 1e-6) && near(A.error_budget_remaining, -4, 1e-6), `${A.budget_consumed} / ${A.error_budget_remaining}`);
  s.checkStream('availability: state breaching', /breach|exhaust|violat|critical/i.test(A.state || ''), A.state);
  s.checkStream('availability: burn rates reported', A.burn_rates && Object.keys(A.burn_rates).length > 0, JSON.stringify(A.burn_rates));
  s.checkStream('availability: time to exhaustion is 0 (already spent)', A.time_to_exhaustion_s === 0, A.time_to_exhaustion_s);

  const L = (await get(lId)).j?.status || {};
  // Good = fast AND successful? The latency SLI counts requests under the
  // threshold: 170 fast of 200.
  s.checkStream('latency: 170 of 200 under 250 ms', L.total === 200 && L.good === 170, `${L.good}/${L.total}`);
  s.checkStream('latency: SLI = 0.85', near(L.sli, 0.85), L.sli);
  s.checkStream('latency: budget remaining = 1 - 1.5', near(L.error_budget_remaining, -0.5, 1e-6), L.error_budget_remaining);

  const list = await c.get('/api/slos?range=1h');
  const mine = (list.json || []).filter((x) => ids.includes(x.id));
  s.checkStream('list shows both SLOs with status and sparkline', mine.length === 2 && mine.every((x) => x.status && Array.isArray(x.spark)), `${mine.length}`);

  const up = await c.put(`/api/slos/${aId}`, { ...avail, objective: 0.9 });
  s.check('edit objective', up.status === 200 && up.json?.objective === 0.9 && up.json?.version === 2, `HTTP ${up.status} v${up.json?.version} ${up.json?.error || ''}`);
  const A2 = (await c.get(`/api/slos/${aId}?range=1h`)).json?.status || {};
  // 10 % budget = 20 allowed; 10 bad -> half consumed.
  s.checkStream('budget follows the new objective (0.5 left)', near(A2.error_budget_remaining, 0.5, 1e-6), A2.error_budget_remaining);

  const { visit } = await browser(s, c);
  await visit('/slos', { expect: [avail.name, lat.name] });
  await visit(`/slos/${aId}`, { expect: CFG.stream ? [avail.name, '95'] : [avail.name] });
  await visit(`/slos/${lId}/edit`, { expect: [svc] });
  await visit('/slos/new', {});

  for (const id of ids) {
    const d = await c.del(`/api/slos/${id}`);
    s.check('delete SLO', [200, 204].includes(d.status), `HTTP ${d.status}`);
  }
  const gone = await c.get(`/api/slos/${aId}`);
  s.check('deleted SLO is 404', gone.status === 404, `HTTP ${gone.status}`);
});
