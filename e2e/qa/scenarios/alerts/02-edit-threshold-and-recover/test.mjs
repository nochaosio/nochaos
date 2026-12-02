// Alerts, scenario 02: edit the threshold of a firing rule in the editor; it goes back to
// OK and the history in the detail shows Firing -> OK.
import { scenario } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../lib/data.mjs';
import { apmRule, createRule, summary, waitState } from '../_data.mjs';

const web = name('app'); const api = name('boleto'); const rule = name('boleto-erros');
await scenario(import.meta.url, {
  title: 'Alerts: edit the threshold and see the rule recover',
  objetivo: 'Whoever tunes a noisy alert opens "Edit", raises the threshold, saves and sees the rule go back to OK, with the transition recorded in the detail history.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 40 `app -> boleto` requests, 10 with an error (25 %)', 'Create through the API the rule error_rate > 10 % over 15 min and wait for firing', 'Open the detail and click "Edit"', 'Check that the threshold loads as 10 (%)', 'Change it to 90 and click "Save changes"', 'Wait for OK and check the history in the detail'],
  entrada: '- `qa-s-<RUN>-boleto`: 40 x `GET /boletos`, 10 with HTTP 500\n- Rule `qa-s-<RUN>-boleto-erros`: > 0.1 -> edited to > 0.9',
  esperado: ['Editor opens with Threshold (%) = 10 and the rule name', 'After saving: back to the detail, API with threshold 0.9 and "> 90%" on screen', 'Rule goes back to OK', 'History: "Firing →" followed by OK; API with ->firing and firing->ok'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(40, { op: '/boletos', errors: 10, durMs: 40, startAgoMs: 120000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 40 });
  const id = await createRule(f, c, apmRule(rule, api, 0.1));
  const fire = await waitState(c, id, 'firing');
  f.check('rule fires (25 % > 10 %)', fire.done, `${fire.st?.state} ${fire.st?.value}`);
  const t = await f.desk(`/alerts/${id}`);
  await t.see([rule, 'Firing']);
  await t.click('Edit', { within: '#main', exact: true });
  t.expectUrl(new RegExp(`/alerts/${id}/edit`));
  await t.see('Edit alert');
  const th = await t.page.$eval('#main input[inputmode=decimal]', (e) => e.value).catch(() => null);
  f.ui('threshold loaded as 10 (%)', th === '10', th);
  const nm = await t.page.$eval('#main input[placeholder="e.g. Checkout error rate"]', (e) => e.value).catch(() => null);
  f.ui('name loaded', nm === rule, nm);
  await t.type('input[inputmode=decimal]', '90', { label: 'change the threshold to 90' });
  const s = await summary(t.page);
  f.ui('summary changes to "> 90%"', s.includes('> 90% over 15 min'), s.slice(0, 160));
  await t.click('Save changes', { within: '#main' });
  await new Promise((r) => setTimeout(r, 1500));
  t.expectUrl(new RegExp(`/alerts/${id}$`), 'back to the rule detail');
  const r = (await c.get(`/api/alerts/${id}`)).json || {};
  f.check('API: threshold 0.9 stored, the rest unchanged', Math.abs(r.threshold - 0.9) < 1e-9 && r.window_s === 900 && r.config?.service === api && r.name === rule, `${r.threshold} ${r.window_s} ${r.config?.service}`);
  await t.see('> 90%', { label: 'detail shows the threshold > 90%' });
  const ok = await waitState(c, id, 'ok', 180000);
  f.check('rule goes back to OK', ok.done, ok.st?.state);
  await t.open(`/alerts/${id}`);
  await t.see(['OK', 'Firing →'], { timeout: 40000, label: 'history shows the Firing → OK transition' });
  const hist = ((await c.get(`/api/alerts/${id}/history`)).json || []).map((x) => `${x.from}->${x.to}`);
  f.check('API: history with ->firing and firing->ok', hist.some((x) => x.endsWith('->firing')) && hist.includes('firing->ok'), hist.join(' '));
  await t.shot('historico', { text: 'History' }, 'History: Firing -> OK after the edit');
  t.clean();
});
