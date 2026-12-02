// AI > LLM overview, scenario 03: the Services table lists each service with its spend; clicking a
// service filters the page and the chip removes the filter.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, cost, kpi, prices, rowCells, send, usd, waitOverview } from '../../_data.mjs';

const svcA = name('busca'); const svcB = name('suporte');
const A = { model: 'gpt-5-mini', provider: 'openai', input: 40000, output: 5000 };
const B = { model: 'gemini-2.5-flash', provider: 'gcp.gemini', input: 10000, output: 1000 };
await scenario(import.meta.url, {
  title: 'AI > LLM overview: filter by service from the Services table',
  objetivo: 'Whoever splits spend by application sees each service with calls and cost, and isolates one service with one click (basic chargeback with nothing to configure).',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment'],
  passos: ['Send 2 `gpt-5-mini` calls under `qa-s-<RUN>-busca` and 4 `gemini-2.5-flash` calls under `qa-s-<RUN>-suporte`', 'Open AI > LLM overview in the `qa-scn` environment, 15 min, no filter', 'Check the 2 rows in the Services table', 'Click `qa-s-<RUN>-busca`', 'Check the URL, the KPIs and that the other service is gone', 'Remove the `service:` chip'],
  entrada: '- `qa-s-<RUN>-busca`: 2 x `gpt-5-mini` 40,000 / 5,000 tokens (list $0.25 / $2)\n- `qa-s-<RUN>-suporte`: 4 x `gemini-2.5-flash` 10,000 / 1,000 tokens (list $0.30 / $2.50)',
  esperado: ['Services: busca with 2 calls and cost 2 x $0.02; suporte with 4 and 4 x $0.0055', 'Click: URL `service=qa-s-<RUN>-busca`, Model calls 2, suporte off the page', 'Chip removed: URL without `service=`, both rows back'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, svcA, calls([A, A]), 'busca service spans');
  await send(f, c, key, svcB, calls([B, B, B, B]), 'suporte service spans');
  const cat = await prices(c);
  const cA = 2 * cost(cat, A); const cB = 4 * cost(cat, B);
  const env = key.environment;
  const wa = await waitOverview(c, `service=${svcA}&range=15m&env=${env}`, 2);
  const wb = await waitOverview(c, `service=${svcB}&range=15m&env=${env}`, 4);
  f.check('API: busca 2 calls, suporte 4', wa.ov?.totals?.calls === 2 && wb.ov?.totals?.calls === 4, `${wa.ov?.totals?.calls} / ${wb.ov?.totals?.calls}`);

  const t = await f.desk(`/llm?range=15m&env=${env}`);
  await t.see([svcA, svcB]);
  const ra = await rowCells(t.page, svcA, 'Services');
  const rb = await rowCells(t.page, svcB, 'Services');
  // Services columns: Service, Calls, Errors, Input, Output, Cached, Cost, Share
  f.ui(`Services: busca with 2 calls and ${usd(cA)}`, ra && ra[1] === '2' && ra[6] === usd(cA), JSON.stringify(ra));
  f.ui(`Services: suporte with 4 calls and ${usd(cB)}`, rb && rb[1] === '4' && rb[6] === usd(cB), JSON.stringify(rb));
  await t.clickRow(svcA, { selector: '#main tbody tr' });
  t.expectUrl(new RegExp(`service=${svcA}`));
  await t.notSee(svcB, { label: 'the suporte service disappears with the filter', timeout: 30000 });
  const k = await kpi(t.page, 'Model calls');
  f.ui('KPI Model calls = 2', k?.value.startsWith('2'), k?.value);
  const sp = await kpi(t.page, 'Spend in the range');
  f.ui(`KPI Spend = ${usd(cA)}`, sp?.value.startsWith(usd(cA)), sp?.value);
  await t.see('gpt-5-mini', { label: 'Models shows only the service model' });
  await t.notSee('gemini-2.5-flash', { label: 'the other service model is out of the Models table' });
  await t.shot('filtro-servico', { text: 'click a service to filter' }, 'Services with the busca service filter');
  await t.click(`service: ${svcA}`, { within: '#main' });
  f.ui('URL without service= after removing the chip', !/service=/.test(t.page.url()), t.page.url().replace(/^https?:\/\/[^/]+/, ''));
  await t.see([svcA, svcB], { label: 'both services come back' });
  t.clean();
});
