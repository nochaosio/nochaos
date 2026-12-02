// Alerts, scenario 01: create an APM error rate rule in the editor (not through the API), test it
// against the current data, save it and see it fire.
import { scenario } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService, until } from '../../lib/data.mjs';
import { summary, waitState } from '../_data.mjs';

const web = name('loja'); const api = name('carrinho'); const rule = name('carrinho-erros');
await scenario(import.meta.url, {
  title: 'Alerts: create an APM error rate rule in the editor',
  objetivo: 'A user creates through the form an alert "cart error rate above 10 % over 15 min", checks with "Test against current data" that it would fire with the real value (25 %), saves it and sees the rule fire, as in a Datadog APM monitor.',
  pre: ['Account `e2e-tests` signed in (limit 30 rules)', 'Key in the `qa-scn` environment'],
  passos: ['Send 40 `loja -> carrinho` requests, 10 with an error', 'Wait for carrinho in RED and in the editor service list (`/api/traces/services`)', 'Open Alerts and click "New alert"', 'Type APM; Service = carrinho; Metric = Error rate; Is above; Threshold 10; Over the last 15 min; Fire after immediately; Name; Severity Critical', 'Check the summary', 'Click "Test against current data"', 'Click "Create alert"', 'Wait for it to fire and check the detail'],
  entrada: '- `qa-s-<RUN>-carrinho`: 40 x `GET /carrinho`, 10 with HTTP 500 (25 %)\n- Rule: `qa-s-<RUN>-carrinho-erros`, error rate > 10 % over 15 min, immediately, critical',
  esperado: ['Summary "Alert when error rate of qa-s-<RUN>-carrinho > 10% over 15 min."', 'Test: "Current value 25%: the alert would be firing"', 'After creating: URL `/alerts/<id>` and the API with threshold 0.1, window 900, for 0, critical', 'Rule firing; detail with Firing, Current value 25% and Threshold > 10%'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(40, { op: '/carrinho', errors: 10, durMs: 40, startAgoMs: 120000, spreadMs: 1000 }) });
  const w = await waitService(c, api, { calls: 40 });
  f.check('RED: 40 calls and 25 % errors', w.done && Math.abs(w.s.error_rate - 0.25) < 0.005, `${w.n} / ${w.s?.error_rate}`);
  const ts = await until(async () => ({ done: ((await c.get('/api/traces/services')).json || []).includes(api) }), { timeout: 120000, every: 5000 });
  f.check('service available to the editor (/api/traces/services)', ts.done);
  const t = await f.desk('/alerts');
  await t.click('New alert', { within: '#main' });
  t.expectUrl(/\/alerts\/new/);
  await t.see('1. What to watch');
  // The service list arrives after the form (useAsync): wait for the option to exist.
  const has = await until(async () => { const o = await t.page.$$eval('#main select[required] option', (os) => os.map((x) => x.value)).catch(() => []); return { done: o.includes(api), o }; }, { timeout: 20000, every: 500 });
  const opts = has.o || [];
  f.info('Service options in the editor', `${opts.length} options; has carrinho: ${opts.includes(api)}`);
  await t.select('#main select[required]', api, { label: `choose "${api}" in "Service"` });
  await t.select('Metric', 'Error rate');
  await t.select('Is', 'above');
  await t.type('input[inputmode=decimal]', '10', { label: 'type 10 into "Threshold (%)"' });
  await t.select('Over the last', '15 min');
  await t.select('Fire after', 'immediately');
  await t.type('Checkout error rate', rule, { label: 'type the rule name' });
  await t.click('Critical', { within: '#main form', exact: true });
  const s = await summary(t.page);
  f.ui('summary describes the condition', s.includes(`Alert when error rate of ${api} > 10% over 15 min.`), s.slice(0, 200));
  let pv = '';
  for (let i = 0; i < 6 && !/Current value/.test(pv); i++) {
    await t.click('Test against current data', { within: '#main' });
    pv = await summary(t.page);
    if (!/Current value/.test(pv)) await new Promise((r) => setTimeout(r, 10000));
  }
  f.ui('test: current value 25% and "would be firing"', /Current value 25%: the alert would be firing/.test(pv), pv.match(/(Current value[^.]*|No data[^.]*)/)?.[0] || pv.slice(0, 160));
  await t.shot('editor-preenchido', { selector: '#main form' }, 'Editor filled in, with the test against the current data');
  await t.click('Create alert', { within: '#main' });
  await until(async () => ({ done: /\/alerts\/[0-9a-z-]{8,}$/i.test(new URL(t.page.url()).pathname) && !/new$/.test(t.page.url()) }), { timeout: 15000, every: 500 });
  const id = new URL(t.page.url()).pathname.split('/').pop();
  t.expectUrl(/\/alerts\/[0-9a-z-]{8,}/);
  if (id && id !== 'new') f.onCleanup(() => c.del(`/api/alerts/${id}`));
  const r = (await c.get(`/api/alerts/${id}`)).json || {};
  f.check('API: rule stored as filled in', r.name === rule && r.kind === 'apm' && r.config?.service === api && r.config?.metric === 'error_rate' && r.op === '>' && Math.abs(r.threshold - 0.1) < 1e-9 && r.window_s === 900 && r.for_s === 0 && r.severity === 'critical', JSON.stringify({ n: r.name, op: r.op, th: r.threshold, w: r.window_s, for: r.for_s, sev: r.severity, cfg: r.config }).slice(0, 220));
  const fire = await waitState(c, id, 'firing');
  f.check('rule fires with value 0.25', fire.done && Math.abs(fire.st.value - 0.25) < 0.01, `${fire.st?.state} ${fire.st?.value}`);
  await t.open(`/alerts/${id}`);
  await t.see([rule, 'Firing', 'Current value', '25%', '> 10%'], { label: 'detail shows Firing, 25% and the threshold > 10%' });
  await t.see('Service ' + api, { label: '"Service <carrinho>" shortcut to investigate' });
  await t.shot('detalhe-firing', { selector: '#main .grid.g4' }, 'Detail: current value 25% above the 10% threshold');
  t.clean();
});
