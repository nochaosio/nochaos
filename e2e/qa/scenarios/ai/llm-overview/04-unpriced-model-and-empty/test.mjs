// AI > LLM overview, scenario 04: a model outside the catalog counts calls and tokens but no cost,
// and the page warns and links to the prices page; a filter with no data explains how to instrument.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, prices, rowCells, send, waitOverview } from '../../_data.mjs';

const svc = name('interno');
const model = name('inhouse-7b');
const SONNET = { model: 'claude-sonnet-5-5', input: 1000, output: 100 };
await scenario(import.meta.url, {
  title: 'AI > LLM overview: unpriced model warns, and a filter with no data shows the empty state',
  objetivo: 'An in-house model (fine-tune, self-hosted) must not disappear or show up as free without a warning: the page counts the calls, says the price is missing and links to Prices and budget. A filter with no calls explains how to send data.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment', 'No custom price for `qa-s-<RUN>-inhouse-7b`'],
  passos: ['Send 2 calls of the model `qa-s-<RUN>-inhouse-7b` (provider `self-hosted`) and 1 `claude-sonnet-5-5` under `qa-s-<RUN>-interno`', 'Open AI > LLM overview filtered by the service', 'Check the "no price in the catalog" warning with the model name and the Cost cell "no price"', 'Click "Add prices"', 'Open the overview with `service=qa-s-<RUN>-nada`'],
  entrada: '- 2 x `qa-s-<RUN>-inhouse-7b`: 3,000 / 500 tokens\n- 1 x `claude-sonnet-5-5`: 1,000 / 100 tokens',
  esperado: ['API: 3 calls, `unpriced_models` with the model, `unpriced_calls` 2', 'Page: banner with the model, model row with 2 calls and Cost "no price"', '"Add prices" goes to `/llm-prices`', 'Service with no data: "No LLM calls in this range" and the install block'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const cat = await prices(c);
  f.check('precondition: model has no price in the catalog', !cat.some((p) => model.startsWith(p.model)), '');
  await send(f, c, key, svc, calls([{ model, provider: 'self-hosted', input: 3000, output: 500 }, { model, provider: 'self-hosted', input: 3000, output: 500 }, SONNET]));
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitOverview(c, q, 3);
  const ov = w.ov;
  f.check('API: 3 calls, 2 unpriced, model in unpriced_models', ov?.totals?.calls === 3 && ov.totals.unpriced_calls === 2 && ov.unpriced_models?.includes(model), JSON.stringify({ calls: ov?.totals?.calls, unpriced: ov?.totals?.unpriced_calls, models: ov?.unpriced_models }));
  f.check('API: tokens of the unpriced model count', ov?.totals?.tokens?.input === 7000 && ov.totals.tokens.output === 1100, JSON.stringify(ov?.totals?.tokens));

  const t = await f.desk(`/llm?${q}`);
  await t.see([/no price in the catalog/i, model], { label: 'banner warns that the model has no price' });
  const r = await rowCells(t.page, model, 'Models');
  f.ui('model row: 2 calls, provider self-hosted, Cost "no price"', r && r[1] === 'self-hosted' && r[2] === '2' && r[9] === 'no price', JSON.stringify(r));
  await t.shot('sem-preco', { text: 'no price in the catalog' }, 'Unpriced model warning');
  await t.click('Add prices', { within: '#main' });
  t.expectUrl(/\/llm-prices/);
  await t.see('Prices and budget', { label: '"Add prices" opens Prices and budget' });

  await t.open(`/llm?service=${name('nada')}&range=15m&env=${key.environment}`);
  await t.see(['No LLM calls in this range', 'OTEL_EXPORTER_OTLP_ENDPOINT'], { label: 'empty state with instrumentation instructions' });
  await t.shot('vazio', { text: 'No LLM calls in this range' }, 'Empty state explains how to send GenAI spans');
  t.clean();
});
