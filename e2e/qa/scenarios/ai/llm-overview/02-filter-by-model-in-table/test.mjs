// AI > LLM overview, scenario 02: clicking a model in the table filters the whole page (URL, KPIs,
// tables) and the "model: ..." chip removes the filter.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, cost, kpi, near, prices, rowCells, send, usd, waitOverview } from '../../_data.mjs';

const svc = name('resumo');
const SONNET = { model: 'claude-sonnet-5-5', input: 8000, output: 400 };
const HAIKU = { model: 'claude-haiku-5-5', input: 20000, output: 2000 };
await scenario(import.meta.url, {
  title: 'AI > LLM overview: filter by model by clicking the Models table',
  objetivo: 'As in Datadog LLM Observability, one click on a model isolates its spend: the URL keeps the filter (shareable link), the KPIs and tables count only that model, and the filter goes away with one click.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment'],
  passos: ['Send 2 `claude-sonnet-5-5` calls (1 with error `rate_limit_error`) and 3 `claude-haiku-5-5` calls under `qa-s-<RUN>-resumo`', 'Open AI > LLM overview filtered by the service', 'Check Errors 50% on the Sonnet row', 'Click the `claude-haiku-5-5` row', 'Check the URL `model=claude-haiku-5-5`, the KPIs and that Sonnet is gone', 'Click the `model: claude-haiku-5-5` chip'],
  entrada: '- 2 x `claude-sonnet-5-5` 8,000 / 400 tokens, the 2nd with error status `rate_limit_error`\n- 3 x `claude-haiku-5-5` 20,000 / 2,000 tokens (list $0.10 / $0.50 per million = $0.003 each)',
  esperado: ['Without a model filter: 5 calls, Sonnet with Errors 50%', 'After the click: URL with `model=claude-haiku-5-5`, Model calls 3, Spend = 3 x the Haiku cost, no Sonnet row', 'Chip removed: URL without `model=`, 5 calls again'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, svc, calls([SONNET, { ...SONNET, error: 'rate_limit_error' }, HAIKU, HAIKU, HAIKU]));
  const cat = await prices(c);
  const haiku = 3 * cost(cat, HAIKU);
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitOverview(c, q, 5);
  f.check('API: 5 calls, 1 error', w.ov?.totals?.calls === 5 && w.ov.totals.errors === 1, JSON.stringify(w.ov?.totals || {}).slice(0, 120));
  const wm = await waitOverview(c, `${q}&model=claude-haiku-5-5`, 3);
  f.check('API with model=: 3 calls and exact Haiku cost', wm.ov?.totals?.calls === 3 && near(wm.ov.totals.cost_usd, haiku), `${wm.ov?.totals?.calls} calls, ${wm.ov?.totals?.cost_usd} (expected ${haiku})`);

  const t = await f.desk(`/llm?${q}`);
  await t.see(['claude-sonnet-5-5', 'claude-haiku-5-5']);
  const rs = await rowCells(t.page, 'claude-sonnet-5-5', 'Models');
  f.ui('Sonnet row: 2 calls, Errors 50%', rs && rs[2] === '2' && rs[3] === '50%', JSON.stringify(rs));
  await t.clickRow('claude-haiku-5-5', { selector: '#main tbody tr' });
  t.expectUrl(/model=claude-haiku-5-5/);
  await t.see('model: claude-haiku-5-5', { label: 'model filter chip shows up' });
  await t.notSee('claude-sonnet-5-5', { label: 'Sonnet disappears from the tables with the filter', timeout: 30000 });
  const k = await kpi(t.page, 'Model calls');
  f.ui('KPI Model calls = 3 with the filter', k?.value.startsWith('3'), k?.value);
  const sp = await kpi(t.page, 'Spend in the range');
  f.ui(`KPI Spend = ${usd(haiku)} with the filter`, sp?.value.startsWith(usd(haiku)), sp?.value);
  await t.shot('filtro-modelo', { text: 'Filtered by' }, 'Model filter chip');
  await t.click('model: claude-haiku-5-5', { within: '#main' });
  f.ui('URL without model= after removing the chip', !/model=/.test(t.page.url()), t.page.url().replace(/^https?:\/\/[^/]+/, ''));
  await t.see('claude-sonnet-5-5', { label: 'Sonnet comes back without the filter' });
  const k2 = await kpi(t.page, 'Model calls');
  f.ui('KPI Model calls back to 5', k2?.value.startsWith('5'), k2?.value);
  t.clean();
});
