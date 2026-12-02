// AI > Prices and budget, scenario 04: the form rejects an invalid price before sending, the search
// filters the catalog and the "Your prices" filter explains when it is empty.
import { scenario } from '../../../lib/scenario.mjs';
import { buttonState, prices } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'AI > Prices and budget: form validation and catalog search',
  objetivo: 'Typing mistakes (space in the id, negative price, invalid attribute) are blocked with a message before saving, and whoever looks for a model in the 30+ entry catalog filters by name or provider.',
  pre: ['Account `e2e-tests` signed in (owner), module `llm` on'],
  passos: ['Open AI > Prices and budget, click "Add a price"', 'Type `bad model` in Model and 1/1 in the prices', 'Change to `qa-ok` and Input `-1`', 'Click "Cancel"', 'Search `gemini`, then `Google Gemini` (provider name), then `zzz-nada`', 'Click "Your prices"', 'Type `app team` in "Charge costs back by"', 'Call `PUT /api/llm/prices` with a negative price'],
  entrada: '- Model `bad model`, `qa-ok`; Input `-1`\n- Searches `gemini`, `Google Gemini`, `zzz-nada`\n- Attribute `app team`',
  esperado: ['Space in the id: "no spaces or quotes" and "Save price" disabled', 'Negative price: "Input price must be a number between 0 and 100000." and button disabled', 'Cancel closes the form', '`gemini` and `Google Gemini`: only the Gemini rows of the catalog; `zzz-nada`: "No model matches"', '"Your prices" with no custom prices: "No prices of your own yet"', 'Attribute with a space: message and "Save settings" disabled', 'API rejects a negative price with 400'],
}, async (f) => {
  const c = await f.signIn();
  const cat = await prices(c);
  const gem = cat.filter((p) => !p.custom && p.provider === 'gcp.gemini').length;
  const t = await f.desk('/llm-prices');
  await t.click('Add a price', { within: '#main' });
  await t.type('llama', 'bad model');
  await t.type('Input, per', '1');
  await t.type('Output, per', '1');
  await t.see('no spaces or quotes', { label: 'id with a space: message explains' });
  f.ui('id with a space: "Save price" disabled', (await buttonState(t.page, 'Save price')) === 'disabled');
  await t.type('llama', 'qa-ok');
  await t.type('Input, per', '-1');
  await t.see('Input price must be a number between 0 and 100000.', { label: 'negative price: message explains' });
  f.ui('negative price: "Save price" disabled', (await buttonState(t.page, 'Save price')) === 'disabled');
  await t.shot('validacao', { text: 'New price' }, 'Form rejects a negative price');
  await t.click('Cancel', { within: '#main' });
  await t.notSee('New price', { label: 'Cancel closes the form' });

  const catRows = () => t.page.$$eval('#main tbody tr', (trs) => trs.filter((r) => r.offsetParent).map((r) => r.innerText.replace(/\s+/g, ' ')));
  await t.type('Model or provider', 'gemini');
  let rs = await catRows();
  f.ui(`search "gemini": ${gem} rows, all Gemini`, rs.length === gem && rs.every((x) => /gemini/i.test(x)), `${rs.length} rows`);
  await t.type('Model or provider', 'Google Gemini');
  rs = await catRows();
  f.ui('search by provider name ("Google Gemini") also finds them', rs.length === gem, `${rs.length} rows`);
  await t.type('Model or provider', 'zzz-nada');
  await t.see('No model matches', { label: 'search with no results explains' });
  await t.type('Model or provider', '');
  await t.click('Your prices', { within: '#main' });
  const mine = (await prices(c)).filter((p) => p.custom);
  if (mine.length === 0) await t.see('No prices of your own yet', { label: 'empty "Your prices" explains' });
  else { rs = await catRows(); f.ui('"Your prices": only custom prices', rs.length === mine.length && rs.every((x) => /yours/.test(x)), `${rs.length} rows, ${mine.length} custom`); }
  await t.click('All', { within: '#main', exact: true });

  await t.type('app.team', 'app team');
  await t.see('Letters, digits, dots, dashes, underscores and slashes only.', { label: 'attribute with a space: message' });
  f.ui('invalid attribute: "Save settings" disabled', (await buttonState(t.page, 'Save settings')) === 'disabled');
  await t.shot('atributo', { text: 'Charge costs back by' }, 'Invalid chargeback attribute blocked');
  const r = await c.put('/api/llm/prices', { model: 'qa-s-negativo', input: -1, output: 1 });
  f.check('API rejects a negative price (400)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  if (r.status === 200) await c.del('/api/llm/prices/qa-s-negativo');
  t.clean();
});
