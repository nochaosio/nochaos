// AI > Prices and budget, scenario 01: adding the price of an in-house model through the page makes
// the LLM overview go from "no price" to the cost computed with that price.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, kpi, near, rowCells, send, usd, waitOverview } from '../../_data.mjs';

const svc = name('ft');
const model = name('ft-modelo');
const CALL = { model, provider: 'self-hosted', input: 100000, output: 10000 };
await scenario(import.meta.url, {
  title: 'AI > Prices and budget: custom model price recalculates the cost',
  objetivo: 'Whoever runs an in-house model (or pays a negotiated price) enters the price per million tokens and the spend shows up in the LLM overview, retroactively for the calls already sent.',
  pre: ['Account `e2e-tests` signed in (owner), module `llm` on', 'Key in the `qa-scn` environment'],
  passos: ['Send 2 calls of the model `qa-s-<RUN>-ft-modelo` (100,000 / 10,000 tokens) under `qa-s-<RUN>-ft`', 'Check in the overview: Cost "no price"', 'Open AI > Prices and budget, click "Add a price"', 'Fill in Model, Provider `self-hosted`, Input `1.5`, Output `6` and save', 'Check the notice, and the "Your prices" filter with the "yours" tag', 'Go back to the overview filtered by the service'],
  entrada: '- 2 x `qa-s-<RUN>-ft-modelo`: 100,000 input, 10,000 output\n- Custom price: $1.50 input, $6.00 output per million\n- Expected: 2 x (0.15 + 0.06) = $0.42',
  esperado: ['Before: Cost "no price" and the unpriced model warning', 'After saving: "Price of ... saved", row with "yours", $1.50 and $6.00', 'Overview: Spend $0.42, no warning; API cost_usd = 0.42 exactly'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  f.onCleanup(() => c.del(`/api/llm/prices/${encodeURIComponent(model)}`));
  await send(f, c, key, svc, calls([CALL, CALL]));
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitOverview(c, q, 2);
  f.check('API before: 2 unpriced calls, cost 0', w.ov?.totals?.unpriced_calls === 2 && w.ov.totals.cost_usd === 0, JSON.stringify(w.ov?.totals || {}).slice(0, 160));

  const t = await f.desk(`/llm?${q}`);
  await t.see(model);
  const before = await rowCells(t.page, model, 'Models');
  f.ui('before: Cost "no price" on the model row', before?.[9] === 'no price', JSON.stringify(before));

  await t.open('/llm-prices');
  await t.see(['Price catalog', 'Settings']);
  await t.click('Add a price', { within: '#main' });
  await t.see('New price', { label: '"New price" form opens' });
  await t.type('llama', model);
  await t.type('self-hosted', 'self-hosted');
  await t.type('Input, per', '1.5');
  await t.type('Output, per', '6');
  await t.shot('formulario', { text: 'New price' }, 'Custom price form filled in');
  await t.click('Save price', { within: '#main' });
  await t.see(`Price of ${model} saved`, { label: 'price saved notice' });
  await t.click('Your prices', { within: '#main' });
  const r = await rowCells(t.page, model, 'Price catalog');
  // Columns: Model, Provider, Input, Output, Cache read, Cache write, Actions
  f.ui('"Your prices" catalog: model with the yours tag, $1.50 and $6.00, cache "as input"', r && /yours/.test(r[0]) && r[1] === 'self-hosted' && r[2] === '$1.50' && r[3] === '$6.00' && r[4] === 'as input', JSON.stringify(r));
  await t.shot('seus-precos', { text: 'Price catalog' }, '"Your prices" with the entered price');
  const api = (await c.get('/api/llm/settings')).json?.prices?.find((p) => p.custom && p.model === model);
  f.check('API: custom price stored (1.5 / 6)', api?.input === 1.5 && api.output === 6, JSON.stringify(api));

  const ov = (await c.get(`/api/llm/overview?${q}`)).json?.overview;
  f.check('API after: cost = 2 x (0.15 + 0.06) = 0.42 exactly, nothing unpriced', near(ov?.totals?.cost_usd, 0.42, 1e-9) && ov.totals.unpriced_calls === 0, `${ov?.totals?.cost_usd}, unpriced ${ov?.totals?.unpriced_calls}`);
  await t.open(`/llm?${q}`);
  const sp = await kpi(t.page, 'Spend in the range');
  f.ui('overview: Spend $0.42', sp?.value.startsWith(usd(0.42)), sp?.value);
  await t.notSee('no price in the catalog', { label: 'unpriced model warning disappears' });
  const after = await rowCells(t.page, model, 'Models');
  f.ui('model row with $0.42', after?.[9] === '$0.42', JSON.stringify(after));
  t.clean();
});
