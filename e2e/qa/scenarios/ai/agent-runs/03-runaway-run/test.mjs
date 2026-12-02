// AI > Agent runs, scenario 03: a run with 26 model calls (threshold 25) is flagged as
// runaway, counts in the KPI and comes first by cost; another, normal run has no flag.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { agent, chat, cost, kpi, near, prices, rowCells, send, usd, waitRun } from '../../_data.mjs';

const svc = name('runaway');
const big = name('agente-preso'); const small = name('agente-ok');
const M = { model: 'gpt-4.1-mini', provider: 'openai', input: 3000, output: 250 };
await scenario(import.meta.url, {
  title: 'AI > Agent runs: runaway run flagged',
  objetivo: 'A run that makes far more calls than normal burns budget; the page flags it as runaway, counts it in the KPI and sorts by cost so it shows up first.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment', 'Default runaway threshold: 25 model calls in one trace'],
  passos: ['Send the trace `qa-s-<RUN>-agente-preso` with 26 `chat gpt-4.1-mini` and the trace `qa-s-<RUN>-agente-ok` with 2', 'Open Agent runs with `service=` in the URL', 'Check the Runaway runs KPI, the flag and the row order'],
  entrada: '- `agente-preso`: 26 x `gpt-4.1-mini` 3,000 / 250 tokens (list $0.40 / $1.60: $0.0016 each, $0.0416)\n- `agente-ok`: 2 x the same ($0.0032)',
  esperado: ['API: agente-preso with calls 26, flag `runaway: 26 model calls`, exact cost; agente-ok with no flag', 'Page: KPI Runaway runs 1 (25+ model calls), runaway badge on the 1st row, agente-preso above agente-ok', 'KPI "Their cost" = sum of both'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const A = agent(big); const B = agent(small, { startMs: 70000 });
  const spans = [A.span, B.span];
  for (let i = 0; i < 26; i++) spans.push(chat(M, { traceId: A.traceId, parent: A.root, startMs: 89000 - i * 1000, durMs: 500 }));
  for (let i = 0; i < 2; i++) spans.push(chat(M, { traceId: B.traceId, parent: B.root, startMs: 69000 - i * 1000, durMs: 500 }));
  await send(f, c, key, svc, spans);
  const each = cost(await prices(c), M);
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitRun(c, q, A.traceId, (run, j) => run.calls === 26 && j.runs.some((x) => x.trace_id === B.traceId));
  const ra = w.run; const rb = (w.j?.runs || []).find((x) => x.trace_id === B.traceId);
  f.check('API: agente-preso with 26 calls and runaway flag', ra?.calls === 26 && ra.flags.includes('runaway: 26 model calls'), JSON.stringify(ra?.flags));
  f.check('API: exact run cost', near(ra?.cost_usd, 26 * each), `${ra?.cost_usd} (expected ${26 * each})`);
  f.check('API: agente-ok with no flag', rb && rb.calls === 2 && rb.flags.length === 0, JSON.stringify(rb?.flags));
  f.check('API: runaway = 1 in the filtered report', w.j?.runaway === 1, String(w.j?.runaway));

  const t = await f.desk(`/llm-runs?${q}`);
  await t.see([big, small]);
  const k = await kpi(t.page, 'Runaway runs');
  f.ui('KPI Runaway runs = 1 (25+ model calls)', k?.value.startsWith('1') && /25\+ model calls/.test(k.value), k?.value);
  const kc = await kpi(t.page, 'Their cost');
  f.ui(`KPI Their cost = ${usd(28 * each)}`, kc?.value.startsWith(usd(28 * each)), kc?.value);
  const order = await t.page.$$eval('#main tbody tr', (trs) => trs.map((r) => r.innerText));
  const iA = order.findIndex((x) => x.includes(big)); const iB = order.findIndex((x) => x.includes(small));
  f.ui('the most expensive run comes first', iA >= 0 && iB >= 0 && iA < iB, `${iA} < ${iB}`);
  const r = await rowCells(t.page, big, 'Runs');
  f.ui('agente-preso row: 26 calls and runaway badge', r && r[1] === '26' && r[6].includes('runaway: 26 model calls'), JSON.stringify(r));
  const badge = await t.page.evaluate(() => [...document.querySelectorAll('#main .badge')].find((b) => b.innerText.startsWith('runaway'))?.className || '');
  f.ui('runaway badge in red (error)', /error/.test(badge), badge);
  await t.shot('runaway', { text: 'Runaway runs', container: '.grid' }, 'KPI Runaway runs');
  await t.shot('linhas', { text: 'runaway: 26 model calls' }, 'The runaway run at the top of the table');
  t.clean();
});
