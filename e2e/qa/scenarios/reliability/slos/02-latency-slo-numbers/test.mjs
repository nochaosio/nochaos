// Reliability > SLOs, scenario 02: latency SLO; SLI, budget, burn rate and events in the detail
// match the slow requests sent.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { createSlo, near, sloBody, sloTraffic, waitPreview } from '../_data.mjs';

const web = name('web'); const svc = name('busca'); const slo = name('busca-latencia');
await scenario(import.meta.url, {
  title: 'Reliability > SLOs: latency SLO numbers',
  objetivo: 'An SLO "90 % of requests within 250 ms" over 200 requests with 30 slow ones (400 ms) shows SLI 85 %, budget -50 %, burn rate and the good event definition, like the latency SLO in Datadog/Dynatrace.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Per-minute SLI Flink job running'],
  passos: ['Send 200 requests `web -> busca` (30 with 400 ms, 170 with 20 ms, 10 fast errors)', 'Create the latency SLO through the API (250 ms, 90 %, 7 days) and wait for it to count 200', 'Open `/slos/<id>?range=1h`', 'Check KPIs, definition and multiwindow alerts'],
  entrada: '- `qa-s-<RUN>-busca`: 200 x `GET /api/cart`, 30 with 400 ms\n- SLO `qa-s-<RUN>-busca-latencia`: latency, threshold 250 ms, objective 90 %, 7 days\n- Expected: 170/200 = 85 %; budget 10 % = 20 slow allowed, 30 slow = 1.5x consumed, remaining -50 %',
  esperado: ['API: total 200, good 170, SLI 0.85, remaining -0.5, burn rate 1h > 1', 'Screen: SLI 85% / 90%, budget -50%, "Latency ≤ 250 ms" and "span duration ≤ 250 ms" in the definition', 'Burn-rate alerts table present'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sloTraffic(f, c, key, web, svc, { errors: 10, slow: 30 });
  const body = sloBody(slo, svc, { sli: 'latency', latency_threshold_ms: 250, objective: 0.9 });
  await waitPreview(f, c, body, 200);
  const id = await createSlo(f, c, body);
  const s = (await c.get(`/api/slos/${id}?range=1h`)).json?.status || {};
  f.check('API: 170 good of 200, SLI 0.85, remaining -0.5', s.total === 200 && s.good === 170 && near(s.sli, 0.85) && near(s.error_budget_remaining, -0.5), `${s.good}/${s.total} sli ${s.sli} remaining ${s.error_budget_remaining}`);
  f.check('API: 1h burn rate above 1x', s.burn_rates?.['1h'] > 1, JSON.stringify(s.burn_rates));
  const t = await f.desk(`/slos/${id}?range=1h`);
  await t.see([slo, 'SLI (7 days)', '85%', '/ 90%', '-50%'], { timeout: 45000, label: 'KPIs: SLI 85% / 90% and budget -50%' });
  await t.see(['Latency ≤ 250 ms', 'span duration ≤ 250 ms'], { label: 'definition with the 250 ms threshold' });
  await t.see(['Multiwindow burn-rate alerts', 'Burn rate by window'], { label: 'burn rate tables' });
  const burn = await t.page.evaluate(() => [...document.querySelectorAll('#main .kpi')].find((k) => /Burn rate \(1 hour\)/i.test(k.querySelector('.kpi-label')?.textContent || ''))?.querySelector('.kpi-value')?.textContent.trim());
  const want = (v) => (v == null ? '—' : v >= 100 ? `${Math.round(v)}×` : v >= 10 ? `${v.toFixed(1)}×` : v >= 0.01 ? `${v.toFixed(2)}×` : '<0.01×');
  f.ui('KPI "Burn rate (1 hour)" equals the API', burn === want(s.burn_rates?.['1h']), `screen ${burn} / API ${want(s.burn_rates?.['1h'])}`);
  await t.shot('kpis', { selector: '#main .grid.g4' }, 'Latency SLO: SLI 85%, budget -50%');
  await t.shot('definicao', { text: 'Good event' }, 'Good event definition');
  t.clean();
});
