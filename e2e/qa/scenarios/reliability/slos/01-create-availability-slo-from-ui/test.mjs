// Reliability > SLOs, scenario 01: create an availability SLO through the form; the preview and the
// detail show SLI, budget and state matching the sent traffic.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { near, sloBody, sloTraffic, waitPreview } from '../_data.mjs';

const web = name('web'); const svc = name('cart'); const slo = name('cart-disponibilidade');
await scenario(import.meta.url, {
  title: 'Reliability > SLOs: create an availability SLO from the UI',
  objetivo: 'An SRE creates through the form an SLO "99 % of cart requests succeed over 7 days"; the live preview and the detail show the SLI (95 %), the exhausted budget (-400 %) and the state, matching the 200 requests/10 errors sent.',
  pre: ['Account `e2e-tests` with a session (slo module on)', 'Key in the `qa-scn` environment', 'Per-minute SLI Flink job running'],
  passos: ['Send 200 requests `web -> cart` (`GET /api/cart`), 10 with an error', 'Wait for the API preview to count 200', 'Open SLOs with `env=qa-scn` and click "New SLO"', 'Environment qa-scn; Service = cart; All operations; SLI Availability; Objective 99; Window 7 days; Name', 'Check the preview', 'Click "Create SLO"', 'Check the detail and the API'],
  entrada: '- `qa-s-<RUN>-cart`: 200 x `GET /api/cart`, 10 with HTTP 500 (SLI 0.95)\n- SLO `qa-s-<RUN>-cart-disponibilidade`: availability, objective 99 %, window 7 days\n- Budget: 1 % of 200 = 2 errors allowed; 10 errors = 5x consumed, remaining -400 %',
  esperado: ['Preview: SLI 95% and budget -400%', 'After creating: URL `/slos/<id>`, title with the name', 'Detail: SLI 95% / 99%, "Error budget remaining" -400%, state Breaching or Budget exhausted', 'API: total 200, good 190, bad 10, SLI 0.95, remaining -4'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sloTraffic(f, c, key, web, svc, { errors: 10 });
  await waitPreview(f, c, sloBody(slo, svc), 200);
  const t = await f.desk('/slos?env=qa-scn&range=1h');
  await t.click('New SLO', { within: '#main' });
  t.expectUrl(/\/slos\/new/);
  await t.see('1. Scope');
  await t.select('Environment', 'qa-scn');
  await t.type('input[list=slo-services]', svc, { label: 'type the cart service' });
  await t.click('Availability', { within: '#main .segmented', exact: true });
  await t.type('#main input[list=slo-objectives]', '99', { label: 'type 99 into "Objective (%)"' });
  await t.select('Window', '7 days');
  await t.type('Checkout availability', slo, { label: 'type the SLO name' });
  await t.see(['SLI (7 days)', '95%', '-400%'], { timeout: 60000, label: 'preview: SLI 95% and budget -400%' });
  await t.shot('preview', { text: 'Preview' }, 'SLO preview before saving');
  await t.click('Create SLO', { within: '#main' });
  await until(async () => ({ done: /\/slos\/[^/]+$/.test(new URL(t.page.url()).pathname) && !/\/new$/.test(new URL(t.page.url()).pathname) }), { timeout: 15000, every: 500 });
  const id = new URL(t.page.url()).pathname.split('/').pop();
  t.expectUrl(/\/slos\/(?!new)[^/?]+/);
  if (id && id !== 'new') f.onCleanup(() => c.del(`/api/slos/${id}`));
  await t.see([slo, '95%', '-400%'], { timeout: 45000, label: 'detail with name, SLI 95% and budget -400%' });
  await t.see(/Breaching|Budget exhausted/, { label: 'state Breaching or Budget exhausted' });
  const r = (await c.get(`/api/slos/${id}?range=1h`)).json || {};
  const s = r.status || {};
  f.check('API: definition as filled in', r.service === svc && r.sli === 'availability' && near(r.objective, 0.99) && r.window_days === 7 && r.environment === 'qa-scn' && r.operation === '*', JSON.stringify({ svc: r.service, sli: r.sli, o: r.objective, w: r.window_days, env: r.environment, op: r.operation }));
  f.check('API: 200 / 190 / 10, SLI 0.95, remaining -4', s.total === 200 && s.good === 190 && s.bad === 10 && near(s.sli, 0.95) && near(s.error_budget_remaining, -4), `${s.total}/${s.good}/${s.bad} sli ${s.sli} remaining ${s.error_budget_remaining}`);
  await t.shot('detalhe', { selector: '#main .grid.g4' }, 'Detail: SLI 95% against 99%, budget -400%');
  t.clean();
});
