// AI > LLM overview, scenario 01: cost and tokens per model match the GenAI spans sent
// (tokens x price table), in the KPIs and in the Models table.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, cost, count, kpi, near, prices, rowCells, send, usd, waitOverview } from '../../_data.mjs';

const svc = name('chat');
const SONNET = { model: 'claude-sonnet-5-5', input: 12000, output: 800 };
const MINI = { model: 'gpt-4o-mini', provider: 'openai', input: 50000, output: 3000 };
await scenario(import.meta.url, {
  title: 'AI > LLM overview: cost and tokens per model match the spans sent',
  objetivo: 'Whoever looks at LLM spend can trust the number: the cost of each model is input tokens x input price + output tokens x output price, from the account price table, and the KPIs add up exactly what was sent.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment'],
  passos: ['Send 3 `claude-sonnet-5-5` calls and 2 `gpt-4o-mini` calls under the service `qa-s-<RUN>-chat`', 'Compute the expected cost with `GET /api/llm/settings` (catalog)', 'Check `GET /api/llm/overview?service=...`', 'Open AI > LLM overview filtered by the service', 'Check the Spend, Model calls and Tokens KPIs and the rows of the Models table'],
  entrada: '- 3 x `claude-sonnet-5-5`: 12,000 input tokens, 800 output (list: $2 / $10 per million) = $0.032 each\n- 2 x `gpt-4o-mini` (openai): 50,000 input, 3,000 output (list: $0.15 / $0.60) = $0.0093 each\n- Total: 5 calls, 136,000 + 8,400 = 144,400 tokens, $0.1146',
  esperado: ['API: 5 calls, tokens 136,000 / 8,400, cost = computed sum (exact)', 'Page: Spend `$0.11`, Model calls `5`, Tokens `144.4k`', 'Models: claude-sonnet-5-5 with 3 calls and `$0.10`; gpt-4o-mini with 2 and `$0.02`, provider OpenAI'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, svc, calls([SONNET, SONNET, SONNET, MINI, MINI]));
  const cat = await prices(c);
  const want = { sonnet: 3 * cost(cat, SONNET), mini: 2 * cost(cat, MINI) };
  want.total = want.sonnet + want.mini;
  f.info('expected cost (account catalog)', JSON.stringify(want));
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitOverview(c, q, 5);
  const ov = w.ov;
  f.check('API: 5 model calls', ov?.totals?.calls === 5, `${ov?.totals?.calls}`);
  f.check('API: 136,000 input tokens and 8,400 output tokens', ov?.totals?.tokens?.input === 136000 && ov.totals.tokens.output === 8400, JSON.stringify(ov?.totals?.tokens));
  f.check('API: total cost = tokens x price (exact)', near(ov?.totals?.cost_usd, want.total, 1e-9), `got ${ov?.totals?.cost_usd}, expected ${want.total}`);
  const ms = Object.fromEntries((ov?.models || []).map((m) => [m.key, m]));
  f.check('API: cost per model', near(ms['claude-sonnet-5-5']?.cost_usd, want.sonnet) && near(ms['gpt-4o-mini']?.cost_usd, want.mini), `sonnet ${ms['claude-sonnet-5-5']?.cost_usd}/${want.sonnet}, mini ${ms['gpt-4o-mini']?.cost_usd}/${want.mini}`);

  const t = await f.desk(`/llm?${q}`);
  await t.see(['Spend in the range', 'Models', 'claude-sonnet-5-5', 'gpt-4o-mini']);
  await t.see(`service: ${svc}`, { label: 'chip "Filtered by service" shows the service' });
  const spend = await kpi(t.page, 'Spend in the range');
  f.ui(`KPI Spend = ${usd(want.total)}`, spend?.value.startsWith(usd(want.total)), spend?.value);
  const callsK = await kpi(t.page, 'Model calls');
  f.ui('KPI Model calls = 5, 0% errors', callsK?.value.startsWith('5') && /0% errors/.test(callsK.value), callsK?.value);
  const tok = await kpi(t.page, 'Tokens');
  f.ui(`KPI Tokens = ${count(144400)}`, tok?.value.startsWith(count(144400)), tok?.value);
  const rs = await rowCells(t.page, 'claude-sonnet-5-5', 'Models');
  // Columns: Model, Provider, Calls, Errors, Input, Output, Cached, p50, p95, Cost, Share
  f.ui('Models: claude-sonnet-5-5 with 3 calls, 36.0k/2.4k tokens and the right cost', rs && rs[1] === 'Anthropic' && rs[2] === '3' && rs[4] === '36.0k' && rs[5] === '2.4k' && rs[9] === usd(want.sonnet), JSON.stringify(rs));
  const rm = await rowCells(t.page, 'gpt-4o-mini', 'Models');
  f.ui('Models: gpt-4o-mini with 2 calls, provider OpenAI and the right cost', rm && rm[1] === 'OpenAI' && rm[2] === '2' && rm[4] === '100.0k' && rm[5] === '6.0k' && rm[9] === usd(want.mini), JSON.stringify(rm));
  await t.shot('kpis', { text: 'Spend in the range', container: '.grid' }, 'KPIs of the scenario service');
  await t.shot('modelos', { text: 'click a model to filter' }, 'Models table: calls, tokens and cost per model');
  t.clean();
});
