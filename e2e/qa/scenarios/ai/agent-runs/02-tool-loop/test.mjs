// AI > Agent runs, scenario 02: an agent that calls the same tool 7 times in one trace shows up
// in "Tool loops" and with the "loop" flag on the run; clicking the loop opens the trace.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { agent, chat, kpi, rowCells, send, tool, traceSteps, waitRun } from '../../_data.mjs';

const svc = name('loop');
const ag = name('agente-kb');
const toolName = name('search_kb');
await scenario(import.meta.url, {
  title: 'AI > Agent runs: tool loop detected',
  objetivo: 'An agent that does not converge (calls the same tool again and again) is the most expensive agent defect; the page must point it out without the user opening trace after trace.',
  pre: ['Account `e2e-tests` signed in, module `llm` on', 'Key in the `qa-scn` environment', 'Default loop threshold: 5 calls of the same tool'],
  passos: ['Send a trace `invoke_agent qa-s-<RUN>-agente-kb` with 2 `chat claude-haiku-5-5`, 7 `execute_tool qa-s-<RUN>-search_kb` and 1 `execute_tool lookup` (another tool, below the threshold)', 'Open Agent runs with `service=` in the URL', 'Check the Tool loops card and the run flag', 'Click the loop row'],
  entrada: '- 2 x `chat claude-haiku-5-5` 2,000 / 200 tokens\n- 7 x `execute_tool` with `gen_ai.tool.name=qa-s-<RUN>-search_kb`\n- 1 x `execute_tool` `lookup`',
  esperado: ['API: loops with the tool and count 7 (lookup left out), run with flag `loop: qa-s-<RUN>-search_kb called 7 times`', 'Page: KPI Tool loops 1, Tool loops card with the tool and 7, loop badge on the row', 'Clicking the loop opens `/traces/<trace_id>`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const a = agent(ag);
  const H = { model: 'claude-haiku-5-5', input: 2000, output: 200 };
  const spans = [a.span, chat(H, { traceId: a.traceId, parent: a.root, startMs: 89000 }), chat(H, { traceId: a.traceId, parent: a.root, startMs: 60000 }),
    tool('lookup', { traceId: a.traceId, parent: a.root, startMs: 88000 })];
  for (let i = 0; i < 7; i++) spans.push(tool(toolName, { traceId: a.traceId, parent: a.root, startMs: 87000 - i * 3000 }));
  const sentAt = Date.now();
  await send(f, c, key, svc, spans);
  const q = `service=${svc}&range=15m&env=${key.environment}`;
  const w = await waitRun(c, q, a.traceId, (run, j) => j.loops?.some((l) => l.trace_id === a.traceId));
  const loops = (w.j?.loops || []).filter((l) => l.trace_id === a.traceId);
  f.check('API: one loop, of the search_kb tool, with 7 calls (lookup left out)', loops.length === 1 && loops[0].tool === toolName && loops[0].count === 7, JSON.stringify(loops));
  f.check('API: loop flag on the run', w.run?.flags?.includes(`loop: ${toolName} called 7 times`), JSON.stringify(w.run?.flags));
  f.check('API: 8 tool calls, 2 model calls', w.run?.tool_calls === 8 && w.run.calls === 2, `${w.run?.tool_calls} / ${w.run?.calls}`);

  const t = await f.desk(`/llm-runs?${q}`);
  await t.see(['Tool loops', toolName]);
  const k = await kpi(t.page, 'Tool loops');
  f.ui('KPI Tool loops = 1 (threshold 5+)', k?.value.startsWith('1') && /5\+ calls/.test(k.value), k?.value);
  const lr = await rowCells(t.page, toolName, 'Tool loops');
  f.ui('Tool loops card: tool, 7 calls and the trace', lr && lr[0] === toolName && lr[1] === '7' && lr[2] === a.traceId, JSON.stringify(lr));
  const rr = await rowCells(t.page, ag, 'Runs');
  f.ui('run row with the loop flag', rr && rr[6].includes(`loop: ${toolName} called 7 times`), JSON.stringify(rr));
  await t.shot('loops', { text: 'Calls in the run' }, 'Tool loops card with the repeated tool');
  await t.clickRow(toolName, { selector: '#main tbody tr' });
  t.expectUrl(new RegExp(`/traces/${a.traceId}`));
  await traceSteps(f, t, c, a.traceId, sentAt, [`execute_tool ${toolName}`]);
  t.clean();
});
