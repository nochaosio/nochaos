// AI > Agent runs, scenario 01: an agent run with 3 model calls and 2 tools is listed
// with the right numbers, opens the trace with the steps, and is reached from the filtered overview.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { agent, chat, cost, prices, rowCells, send, tool, traceSteps, usd, waitRun, near } from '../../_data.mjs';

const svc = name('agentes');
const ag = name('agente-pedidos');
const M = { model: 'claude-sonnet-5-5', input: 5000, output: 300 };
await scenario(import.meta.url, {
  title: 'AI > Agent runs: agent run listed with its steps',
  objetivo: 'Someone debugging an agent finds the run (a trace with model and tool calls), sees how many calls, tokens and cost it had, and opens the trace with each step, as in LangSmith/Datadog LLM Observability.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment', 'Default thresholds: loop 5, runaway 25'],
  passos: ['Send a trace: `invoke_agent qa-s-<RUN>-agente-pedidos` with 3 `chat claude-sonnet-5-5` and 2 `execute_tool` (`buscar_pedido`, `enviar_email`)', 'Open AI > LLM overview filtered by the service and click "Agent runs: 1 in the range"', 'Check that the service filter carries over to Agent runs', 'Open Agent runs with `service=` in the URL', 'Check the row: agent, Model calls 3, Tool calls 2, Tokens 15.9k, cost, no flags', 'Click the row', 'Open with `service=qa-s-<RUN>-nada`'],
  entrada: '- trace with root `invoke_agent` (`gen_ai.agent.name=qa-s-<RUN>-agente-pedidos`), service `qa-s-<RUN>-agentes`\n- 3 x `chat claude-sonnet-5-5`: 5,000 / 300 tokens ($0.013 each, $0.039 in total)\n- 2 x `execute_tool`: `buscar_pedido`, `enviar_email`',
  esperado: ['API `/api/llm/runs`: calls 3, tool_calls 2, tokens 15,900, exact cost, empty flags', 'From the filtered overview, Agent runs opens with the same service filter', 'Row with the agent name and the numbers', 'Click opens `/traces/<trace_id>` with the `chat` and `execute_tool` spans', 'Service with no data: "No runs in this range"'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const a = agent(ag);
  const spans = [a.span,
    chat(M, { traceId: a.traceId, parent: a.root, startMs: 88000 }),
    tool('buscar_pedido', { traceId: a.traceId, parent: a.root, startMs: 85000 }),
    chat(M, { traceId: a.traceId, parent: a.root, startMs: 82000 }),
    tool('enviar_email', { traceId: a.traceId, parent: a.root, startMs: 79000 }),
    chat(M, { traceId: a.traceId, parent: a.root, startMs: 76000 })];
  const sentAt = Date.now();
  await send(f, c, key, svc, spans);
  const want = 3 * cost(await prices(c), M);
  const env = key.environment;
  const q = `service=${svc}&range=15m&env=${env}`;
  const w = await waitRun(c, q, a.traceId);
  const run = w.run;
  f.check('API: run with 3 model calls and 2 tool calls', run?.calls === 3 && run.tool_calls === 2, JSON.stringify(run || w.j).slice(0, 200));
  f.check('API: 15,900 tokens and exact cost', run && run.tokens.input + run.tokens.output === 15900 && near(run.cost_usd, want), `${run?.tokens?.input}+${run?.tokens?.output}, ${run?.cost_usd} (expected ${want})`);
  f.check('API: agent identified and no flags', run?.agent === ag && run.flags.length === 0, `${run?.agent} ${JSON.stringify(run?.flags)}`);

  // From the filtered overview to Agent runs.
  const t = await f.desk(`/llm?${q}`);
  await t.see('Agent runs: 1 in the range', { label: 'filtered overview offers "Agent runs: 1 in the range"' });
  await t.click('Agent runs', { within: '#main' });
  t.expectUrl(/\/llm-runs/);
  const keeps = new URL(t.page.url()).searchParams.get('service') === svc;
  if (!f.ui('Agent runs keeps the service filter coming from the overview', keeps, t.page.url().replace(/^https?:\/\/[^/]+/, ''))) {
    f.bug({ sev: 'medium', title: 'LLM overview: button "Agent runs: N in the range" loses the service/model filter', detail: `In the overview filtered by service, the button says "Agent runs: 1 in the range" but goes to /llm-runs with only range/env (useLinkWithFilters copies only range and env, apps/portal/src/lib/context.jsx:128; LlmOverview.jsx uses link('/llm-runs')). Agent runs then lists the runs of every service, and the number on the button does not match the page. Agent runs also shows no chip/control when service= or model= is in the URL (LlmRuns.jsx reads the parameters but does not display them), so the filter is invisible.` });
  }

  await t.open(`/llm-runs?${q}`);
  await t.see([ag, 'Runs shown', 'Tool loops']);
  const r = await rowCells(t.page, ag, 'Runs');
  // Columns: Run, Model calls, Tool calls, Tokens, Longest span, Cost, Flags
  f.ui(`run row: 3 calls, 2 tools, 15.9k tokens, ${usd(want)}, no flags`, r && r[1] === '3' && r[2] === '2' && r[3] === '15.9k' && r[5] === usd(want) && r[6] === '', JSON.stringify(r));
  f.ui('row shows the service and the model used', r && r[0].includes(svc) && r[0].includes('claude-sonnet-5-5'), r?.[0]);
  await t.shot('execucao', { text: 'Runs shown', container: '.grid' }, 'Agent runs KPIs filtered by the service');
  await t.shot('linha', { text: ag }, 'The agent run in the Runs table');
  await t.clickRow(ag, { selector: '#main tbody tr' });
  t.expectUrl(new RegExp(`/traces/${a.traceId}`));
  await traceSteps(f, t, c, a.traceId, sentAt, ['chat claude-sonnet-5-5', 'execute_tool buscar_pedido', 'execute_tool enviar_email']);
  await t.shot('trace', { selector: '#main' }, 'The run trace with model and tool calls');

  await t.open(`/llm-runs?service=${name('nada')}&range=15m&env=${env}`);
  await t.see('No runs in this range', { label: 'Agent runs empty state' });
  t.clean();
});
