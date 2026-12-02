// AI > Prices and budget, scenario 02: overriding a model's list price with the table pencil
// changes the cost; the undo button goes back to the list price and the cost goes back with it.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, cost, kpi, near, prices, rowCells, send, usd, waitOverview } from '../../_data.mjs';

const svc = name('negociado');
const MODEL = 'mistral-small';
const CALL = { model: MODEL, provider: 'mistral_ai', input: 1000000, output: 100000 };
await scenario(import.meta.url, {
  title: 'AI > Prices and budget: override a list price and restore the default',
  objetivo: 'Whoever has a negotiated discount adjusts the price of a catalog model and sees the cost change; on undo, the list price comes back and so does the cost (restore default).',
  pre: ['Account `e2e-tests` signed in (owner), module `llm` on', 'Key in the `qa-scn` environment', 'No custom price for `mistral-small` (model not used in the account)'],
  passos: ['Send 1 `mistral-small` call (1,000,000 / 100,000 tokens) under `qa-s-<RUN>-negociado`', 'Check the cost at the list price', 'In Prices and budget, search `mistral-small` and click the "Set your own price" pencil', 'Change Input to `1` and Output to `2`, save', 'Check the cost in the overview', 'Go back, click "Remove your price" and confirm', 'Check the cost again'],
  entrada: '- 1 x `mistral-small`: 1,000,000 input, 100,000 output\n- List: $0.10 / $0.30 per million = $0.13\n- Custom: $1 / $2 per million = $1.20',
  esperado: ['Before: $0.13', 'Pencil opens "Price of mistral-small" with the model filled in', 'After saving: 2 `mistral-small` rows (yours and list), overview $1.20', 'After removing: notice "Your price for mistral-small was removed.", only the list row, overview $0.13'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const cat0 = await prices(c);
  if (cat0.some((p) => p.custom && p.model === MODEL)) { f.block(`a custom price for ${MODEL} already exists in the account`); return; }
  f.onCleanup(() => c.del(`/api/llm/prices/${MODEL}`));
  const list = cost(cat0, CALL);
  await send(f, c, key, svc, calls([CALL]));
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitOverview(c, q, 1);
  f.check(`API: cost at the list price = ${list}`, near(w.ov?.totals?.cost_usd, list), String(w.ov?.totals?.cost_usd));

  const t = await f.desk(`/llm?${q}`);
  let sp = await kpi(t.page, 'Spend in the range');
  f.ui(`before: Spend ${usd(list)}`, sp?.value.startsWith(usd(list)), sp?.value);

  await t.open('/llm-prices');
  await t.type('Model or provider', MODEL);
  const rows0 = await t.rows('#main section:last-of-type tbody tr');
  f.ui('search leaves only the mistral-small row', rows0 === 1, `${rows0} rows`);
  await t.click('Set your own price', { within: '#main' });
  await t.see(`Price of ${MODEL}`, { label: 'pencil opens the model form' });
  const pre = await t.page.evaluate(() => document.querySelector('input[placeholder="e.g. llama-3.3-70b"]')?.value);
  f.ui('form comes with the model filled in', pre === MODEL, pre);
  await t.type('Input, per', '1');
  await t.type('Output, per', '2');
  await t.click('Save price', { within: '#main' });
  await t.see(`Price of ${MODEL} saved`, { label: 'price saved notice' });
  await t.type('Model or provider', MODEL);
  const rows1 = await t.page.$$eval('#main tbody tr', (trs) => trs.map((r) => r.innerText.replace(/\s+/g, ' ')).filter((x) => x.includes('mistral-small')));
  f.ui('custom price row (yours, $1.00/$2.00)', rows1.some((x) => /yours/.test(x) && x.includes('$1.00') && x.includes('$2.00')), JSON.stringify(rows1));
  if (!f.uxc('list price stays visible next to the custom one', rows1.length === 2, `${rows1.length} row(s)`)) {
    f.bug({ sev: 'low', title: 'Prices and budget: overriding a list price makes the list price disappear from the table', detail: 'Catalog.Entries() omits the list entry when there is a custom one for the same model (apps/services/internal/llm/prices.go:94), but the portal expects both: the "undo" icon (Undo2) only shows if the list row exists (apps/portal/src/pages/LlmPrices.jsx, prices.some(x => !x.custom && x.model === p.model)), a condition that is never true. Result: you cannot compare with the list price, and the button to restore the default shows a trash can, as if it would delete.' });
  }
  await t.shot('sobrescrito', { text: 'Price catalog' }, 'Custom price over the list price');

  const ov = (await c.get(`/api/llm/overview?${q}`)).json?.overview;
  f.check('API: cost with the custom price = 1.20 exactly', near(ov?.totals?.cost_usd, 1.2), String(ov?.totals?.cost_usd));
  await t.open(`/llm?${q}`);
  sp = await kpi(t.page, 'Spend in the range');
  f.ui('overview: Spend $1.20', sp?.value.startsWith('$1.20'), sp?.value);

  await t.open('/llm-prices');
  await t.type('Model or provider', MODEL);
  t.page.once('dialog', (d) => { f.info('confirmation', d.message()); d.accept(); });
  await t.click('Remove your price', { within: '#main' });
  await t.see(`Your price for ${MODEL} was removed.`, { label: 'price removed notice' });
  const rows2 = await t.page.$$eval('#main tbody tr', (trs) => trs.map((r) => r.innerText.replace(/\s+/g, ' ')).filter((x) => x.includes('mistral-small')));
  f.ui('only the list row ($0.10/$0.30) is left', rows2.length === 1 && !/yours/.test(rows2[0]) && rows2[0].includes('$0.10'), JSON.stringify(rows2));
  const ov2 = (await c.get(`/api/llm/overview?${q}`)).json?.overview;
  f.check('API: cost goes back to the list price', near(ov2?.totals?.cost_usd, list), String(ov2?.totals?.cost_usd));
  await t.open(`/llm?${q}`);
  sp = await kpi(t.page, 'Spend in the range');
  f.ui(`overview: Spend back to ${usd(list)}`, sp?.value.startsWith(usd(list)), sp?.value);
  t.clean();
});
