// AI observability (module llm): GenAI spans with known tokens go in; calls,
// tokens, cost, agent loops and runaways come out exact. The price is the
// account's own entry for a model of this run, so the test does not depend on
// the built-in list prices (they change with the providers).
import { CFG, Suite, apiKey, hex, ingest, otlpTraces, randHex, signIn, until } from '../../lib/oop.mjs';

const close = (a, b) => Math.abs(Number(a) - b) < 1e-9;

await new Suite('llm').run(async (s) => {
  const c = await signIn(s);
  const me = (await c.get('/api/me')).json;
  if (me?.modules?.llm === false) {
    s.skip('AI observability', 'module.llm is off for this account');
    return;
  }
  const key = await apiKey(s, c);
  const rid = CFG.runId.replace(/[^a-z0-9]/g, '').slice(-8);
  const svc = `llm-e2e-${rid}`;
  const model = `e2e-model-${rid}`;
  const unpriced = `e2e-unpriced-${rid}`;

  // --- the account's price for this run's model, and the thresholds ---------------
  const price = await c.put('/api/llm/prices', { model, provider: 'e2e', input: 2, output: 10, cache_read: 0.2 });
  s.check('custom price saved ($2 in, $10 out, $0.20 cache read per M)', price.status === 200 && price.json?.model === model, `HTTP ${price.status} ${JSON.stringify(price.json).slice(0, 120)}`);
  s.onCleanup(async () => { await c.del(`/api/llm/prices/${encodeURIComponent(model)}`); });
  const settings = (await c.get('/api/llm/settings')).json?.settings || (await c.get('/api/llm/settings')).json;
  const put = await c.put('/api/llm/settings', { ...(settings || {}), loop_tool_calls: 5, runaway_calls: 25 });
  s.check('loop and runaway thresholds set (5 tool calls, 25 model calls)', put.status === 200, `HTTP ${put.status} ${JSON.stringify(put.json).slice(0, 120)}`);
  if (settings) s.onCleanup(async () => { await c.put('/api/llm/settings', settings); });

  // --- the spans ---------------------------------------------------------------------
  let n = 0;
  const sid = () => hex(++n, 16);
  const chat = (traceId, parent, m, input, output, cacheRead, error, startMs) => ({
    traceId, spanId: sid(), parentSpanId: parent, name: `chat ${m}`, kind: 3, startMs, durMs: 120, error,
    attrs: {
      'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'e2e', 'gen_ai.request.model': m,
      'gen_ai.usage.input_tokens': input, 'gen_ai.usage.output_tokens': output,
      ...(cacheRead ? { 'gen_ai.usage.cache_read.input_tokens': cacheRead } : {}),
    },
  });
  const spans = [];
  // 20 single calls of the priced model: 1000 in (400 of them cache reads), 200 out; 2 fail.
  for (let i = 0; i < 20; i++) spans.push(chat(randHex(32), undefined, model, 1000, 200, 400, i < 2 ? 'rate limited' : false, 60000 - i * 500));
  // 5 calls of a model with no price: counted, never priced.
  for (let i = 0; i < 5; i++) spans.push(chat(randHex(32), undefined, unpriced, 100, 50, 0, false, 50000 - i * 500));
  // An agent run that loops: the tool "search" 6 times, 2 model calls of 500 in, 100 out.
  const loopTrace = randHex(32);
  const loopRoot = sid();
  spans.push({ traceId: loopTrace, spanId: loopRoot, name: 'invoke_agent support', kind: 1, startMs: 40000, durMs: 9000,
    attrs: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': `support-${rid}`, 'gen_ai.provider.name': 'e2e' } });
  for (let i = 0; i < 6; i++) spans.push({ traceId: loopTrace, spanId: sid(), parentSpanId: loopRoot, name: 'execute_tool search', kind: 1, startMs: 39000 - i * 1000, durMs: 300,
    attrs: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': 'search' } });
  for (let i = 0; i < 2; i++) spans.push(chat(loopTrace, loopRoot, model, 500, 100, 0, false, 38500 - i * 3000));
  // A runaway: 26 model calls of 10 in, 10 out in one run.
  const runawayTrace = randHex(32);
  const runawayRoot = sid();
  spans.push({ traceId: runawayTrace, spanId: runawayRoot, name: 'invoke_agent planner', kind: 1, startMs: 30000, durMs: 20000,
    attrs: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': `planner-${rid}`, 'gen_ai.provider.name': 'e2e' } });
  for (let i = 0; i < 26; i++) spans.push(chat(runawayTrace, runawayRoot, model, 10, 10, 0, false, 29500 - i * 700));

  const r = await ingest(c, key, 'traces', otlpTraces({ 'service.name': svc, 'deployment.environment.name': CFG.environment }, spans));
  s.check(`${spans.length} spans accepted`, r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 120)}`);

  // Expected, by hand from the spans above:
  //   model calls 20 + 5 + 2 + 26 = 53, errors 2, agent runs 2, tool calls 6
  //   input 20000 + 500 + 1000 + 260 = 21760, output 4000 + 250 + 200 + 260 = 4710, cache read 8000
  //   cost (priced model only): (20000 - 8000 + 1000 + 260) x $2/M + 8000 x $0.20/M + (4000 + 200 + 260) x $10/M
  //        = 0.02652 + 0.0016 + 0.0446 = $0.07272
  const want = { calls: 53, errors: 2, input: 21760, output: 4710, cacheRead: 8000, cost: 0.07272, agentRuns: 2, toolCalls: 6 };
  const q = `range=15m&env=${encodeURIComponent(CFG.environment)}&service=${encodeURIComponent(svc)}`;
  const ov = await until(async () => {
    const x = await c.get(`/api/llm/overview?${q}`);
    const t = x.json?.overview?.totals || {};
    return { done: t.calls === want.calls && t.agent_runs === want.agentRuns && t.tool_calls === want.toolCalls, x };
  }, { timeout: 180000, every: 5000 });
  const o = ov.x?.json?.overview || {};
  const t = o.totals || {};
  s.check('model calls: 53 (agent and tool spans not counted as calls)', t.calls === want.calls, `${t.calls}`);
  s.check('errors: 2', t.errors === want.errors, `${t.errors}`);
  s.check('agent runs 2, tool calls 6', t.agent_runs === want.agentRuns && t.tool_calls === want.toolCalls, `${t.agent_runs} runs, ${t.tool_calls} tools`);
  s.check('tokens: 21760 in, 4710 out, 8000 cache reads', t.tokens?.input === want.input && t.tokens?.output === want.output && t.tokens?.cache_read === want.cacheRead, JSON.stringify(t.tokens));
  s.check('cost: exactly $0.07272 (cache reads at the cache price)', close(t.cost_usd, want.cost), `${t.cost_usd}`);
  s.check('5 calls of the model with no price, listed as unpriced', t.unpriced_calls === 5 && (o.unpriced_models || []).includes(unpriced), `${t.unpriced_calls} ${JSON.stringify(o.unpriced_models)}`);
  const byModel = (m) => (o.models || []).find((g) => g.key === m) || {};
  s.check('by model: the priced one has 48 calls and all the cost', byModel(model).calls === 48 && close(byModel(model).cost_usd, want.cost), JSON.stringify(byModel(model)).slice(0, 160));
  s.check('by model: the unpriced one costs nothing', byModel(unpriced).calls === 5 && byModel(unpriced).cost_usd === 0, JSON.stringify(byModel(unpriced)).slice(0, 160));

  // --- agent runs: the loop and the runaway ----------------------------------------------
  const rr = await until(async () => {
    const x = await c.get(`/api/llm/runs?${q}`);
    const runs = x.json?.runs || [];
    return { done: runs.some((r) => r.trace_id === loopTrace) && runs.some((r) => r.trace_id === runawayTrace) && (x.json?.loops || []).length > 0, x };
  }, { timeout: 120000, every: 5000 });
  const runs = rr.x?.json?.runs || [];
  const loopRun = runs.find((r) => r.trace_id === loopTrace) || {};
  const runaway = runs.find((r) => r.trace_id === runawayTrace) || {};
  s.check('the looping run: 2 model calls, 6 tool calls', loopRun.calls === 2 && loopRun.tool_calls === 6, JSON.stringify(loopRun).slice(0, 200));
  const loop = (rr.x?.json?.loops || []).find((l) => l.trace_id === loopTrace) || {};
  s.check('loop flagged: tool "search" called 6 times in one run', loop.tool === 'search' && loop.count === 6, JSON.stringify(rr.x?.json?.loops).slice(0, 200));
  s.check('runaway flagged: 26 model calls in one run', runaway.calls === 26 && (runaway.flags || []).some((f) => /runaway/.test(f)), JSON.stringify(runaway).slice(0, 200));
  s.check('the runaway run costs 260 x $2/M + 260 x $10/M = $0.00312', close(runaway.cost_usd, 0.00312), `${runaway.cost_usd}`);

  // --- a new price changes the cost of the same calls ------------------------------------
  await c.put('/api/llm/prices', { model, provider: 'e2e', input: 4, output: 20, cache_read: 0.4 });
  const doubled = (await c.get(`/api/llm/overview?${q}`)).json?.overview?.totals?.cost_usd;
  s.check('prices doubled: the same calls now cost $0.14544', close(doubled, want.cost * 2), `${doubled}`);
});
