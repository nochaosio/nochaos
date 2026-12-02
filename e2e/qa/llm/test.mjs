// AI observability (platform docs/llm.md): LLM costs, chargeback, advisor,
// agent loops, prices, AI alerts and the three portal pages.
//
//   node qa/llm/test.mjs     # signs in with OOP_LOGIN/OOP_PASSWORD
//
// The writable run sends GenAI spans with known token counts under a service
// of its own (qa-llm-<run>) and checks the cost to the cent, so a pricing or
// query regression shows as a wrong number, not as an empty page.
import { CFG, Suite, apiKey, ingest, otlpTraces, randHex, signIn, until } from '../../lib/oop.mjs';
import { browser, visit } from '../../lib/ui.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

await new Suite('llm').run(async (s) => {
  const c = await signIn(s);
  const ro = c.me?.role === 'viewer';
  s.check('L1 flag: module llm is on for the account', c.me?.modules?.llm === true, JSON.stringify(c.me?.modules));

  // --- settings and catalog (every role reads) -------------------------------
  let r = await c.get('/api/llm/settings');
  const catalog = r.json?.prices || [];
  s.check('L2 settings and the price catalog answer', r.status === 200 && catalog.length >= 30 && r.json?.prices_as_of, `HTTP ${r.status}, ${catalog.length} prices, as of ${r.json?.prices_as_of}`);
  const opus = catalog.find((p) => p.model === 'claude-opus-5-5');
  s.check('L3 list price of Claude Opus 5.5 is $4 in, $20 out, $0.40 cache read', opus && opus.input === 4 && opus.output === 20 && opus.cache_read === 0.4, JSON.stringify(opus));

  // --- bad input -------------------------------------------------------------
  r = await c.get('/api/llm/overview?range=2y');
  s.check('L4 an unknown range is refused', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  r = await c.get(`/api/llm/overview?service=${encodeURIComponent('x"|delete')}`);
  s.check('L5 a quoted service name is refused, never pasted into LogsQL', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);

  if (ro) {
    r = await c.put('/api/llm/settings', { attribution: '', monthly_budget_usd: 1, loop_tool_calls: 5, runaway_calls: 25 });
    s.check('L6 a viewer cannot change settings', r.status === 403, `HTTP ${r.status}`);
    r = await c.put('/api/llm/prices', { model: 'qa', input: 1, output: 1 });
    s.check('L7 a viewer cannot change prices', r.status === 403, `HTTP ${r.status}`);
    // The demo has loadgen AI traffic (-llm=20): every block must have data.
    r = await c.get('/api/llm/overview?range=1h');
    const ov = r.json?.overview;
    s.check('L8 demo overview has model calls, tokens and cost', r.status === 200 && ov?.totals?.calls > 0 && ov.totals.cost_usd > 0, `calls ${ov?.totals?.calls}, cost ${ov?.totals?.cost_usd}`);
    s.check('L9 demo models are priced (Sonnet, Opus, GPT-4o mini, embeddings)', ['claude-sonnet-5-5', 'claude-opus-5-5', 'gpt-4o-mini', 'text-embedding-3-small'].every((m) => ov?.models?.some((g) => g.key === m && g.unpriced_calls === 0)), (ov?.models || []).map((g) => g.key).join(', '));
    s.check('L10 agent steps and tool executions are not model calls', ov?.totals?.agent_runs > 0 && ov?.totals?.tool_calls > 0 && !ov.models.some((g) => g.key === '(no model)'), `agents ${ov?.totals?.agent_runs}, tools ${ov?.totals?.tool_calls}`);
    s.check('L11 the advisor proposes a smaller model for the summarizer', ov?.advice?.some((a) => a.kind === 'downgrade' && a.service === 'doc-summarizer' && a.suggested === 'claude-sonnet-5-5' && a.savings_usd_30d > 0), JSON.stringify(ov?.advice?.[0] || {}).slice(0, 200));
    s.check('L12 content capture lists the support agent', ov?.content_capture?.some((x) => x.service === 'support-agent'), JSON.stringify(ov?.content_capture));
    r = await c.get('/api/llm/timeline?range=1h');
    s.check('L13 timeline has cost per model and calls', r.status === 200 && r.json?.cost?.length > 0 && r.json?.calls?.[0]?.points?.length > 5, `${r.json?.cost?.length} cost series, step ${r.json?.step_s}s`);
    r = await until(async () => {
      const x = await c.get('/api/llm/runs?range=6h');
      return { done: x.json?.loops?.length > 0, x };
    }, { timeout: 60000, every: 10000 });
    const runs = r.x?.json;
    s.check('L14 runs are priced and the demo agent loops are found', runs?.runs?.length > 0 && runs.runs[0].cost_usd > 0 && runs.loops.some((l) => l.tool === 'search_kb'), `${runs?.runs?.length} runs, ${runs?.loops?.length} loops, ${runs?.runaway} runaway`);
  } else {
    // --- known traffic, known cost ---------------------------------------------
    const svc = `qa-llm-${CFG.runId}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40);
    const key = await apiKey(s, c);
    const tid = randHex(32);
    const root = randHex(16);
    const spans = [{ traceId: tid, spanId: root, name: 'invoke_agent qa-agent', kind: 2, startMs: 60000, durMs: 20000, attrs: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'qa-agent', 'gen_ai.provider.name': 'anthropic' } }];
    // 4 Sonnet calls: 10000 in (4000 cache read), 500 out each; team a.
    for (let i = 0; i < 4; i++) {
      spans.push({ traceId: tid, spanId: randHex(16), parentSpanId: root, name: 'chat claude-sonnet-5-5', kind: 3, startMs: 59000 - i * 4000, durMs: 1500 + i * 100, error: i === 3 ? 'rate_limit_error' : undefined,
        attrs: { 'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'anthropic', 'gen_ai.request.model': 'claude-sonnet-5-5', 'gen_ai.response.model': 'claude-sonnet-5-5-20261001', 'gen_ai.usage.input_tokens': 10000, 'gen_ai.usage.output_tokens': 500, 'gen_ai.usage.cache_read.input_tokens': 4000, 'app.team': 'team-a' } });
    }
    // 6 calls of one tool: a loop at the default threshold (5).
    for (let i = 0; i < 6; i++) {
      spans.push({ traceId: tid, spanId: randHex(16), parentSpanId: root, name: 'execute_tool search', kind: 1, startMs: 57000 - i * 4000, durMs: 100, attrs: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': 'search' } });
    }
    // A model nobody prices, older attribute names (OpenLLMetry), team b.
    spans.push({ traceId: randHex(32), spanId: randHex(16), name: 'chat in-house', kind: 3, startMs: 30000, durMs: 800,
      attrs: { 'gen_ai.system': 'self-hosted', 'gen_ai.request.model': 'qa-inhouse-7b', 'gen_ai.usage.prompt_tokens': 2000, 'gen_ai.usage.completion_tokens': 1000, 'app.team': 'team-b', 'gen_ai.prompt': 'hello' } });
    r = await ingest(c, key, 'traces', otlpTraces({ 'service.name': svc, 'deployment.environment.name': CFG.environment }, spans));
    s.check('L6 GenAI spans accepted', r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 100)}`);

    const sonnet = (4 * (6000 * 2 + 4000 * 0.2 + 500 * 10)) / 1e6; // fresh in, cache read, out
    const q = `service=${encodeURIComponent(svc)}&range=15m`;
    r = await until(async () => {
      const x = await c.get(`/api/llm/overview?${q}`);
      return { done: x.json?.overview?.totals?.calls === 5, x };
    }, { timeout: 180000, every: 5000 });
    let ov = r.x?.json?.overview;
    s.check('L7 the spans show up as 5 model calls, 1 agent run, 6 tool calls', ov?.totals?.calls === 5 && ov.totals.agent_runs === 1 && ov.totals.tool_calls === 6, JSON.stringify(ov?.totals || r.x?.json).slice(0, 200));
    s.check('L8 cost to the cent: snapshot id priced as claude-sonnet-5-5, cache reads at the cache rate', near(ov?.totals?.cost_usd, sonnet), `got ${ov?.totals?.cost_usd}, want ${sonnet}`);
    s.check('L9 the unpriced model counts calls and tokens, not cost', ov?.unpriced_models?.includes('qa-inhouse-7b') && ov.totals.tokens.input === 42000 && ov.totals.tokens.output === 3000, JSON.stringify(ov?.totals?.tokens));
    s.check('L10 error rate counts the rate-limited call', near(ov?.totals?.error_rate, 1 / 5), String(ov?.totals?.error_rate));
    s.check('L11 content capture flags the service', ov?.content_capture?.some((x) => x.service === svc && x.spans === 1), JSON.stringify(ov?.content_capture));

    // --- prices, chargeback, thresholds ----------------------------------------
    const before = (await c.get('/api/llm/settings')).json?.settings;
    s.onCleanup(async () => {
      await c.put('/api/llm/settings', before);
      await c.del('/api/llm/prices/qa-inhouse');
      await c.del('/api/llm/prices/claude-sonnet');
    });
    r = await c.put('/api/llm/prices', { model: 'qa-inhouse', provider: 'self-hosted', input: 1, output: 3 });
    s.check('L12 a price of your own for a prefix', r.status === 200, `HTTP ${r.status} ${r.json?.error || ''}`);
    r = await c.put('/api/llm/prices', { model: 'claude-sonnet', input: 1, output: 5 });
    s.check('L13 a custom prefix overrides list prices', r.status === 200, `HTTP ${r.status}`);
    r = await c.put('/api/llm/prices', { model: 'bad model', input: -1, output: 1 });
    s.check('L14 an invalid price is refused', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
    r = await c.put('/api/llm/settings', { attribution: 'span_attr:app.team', monthly_budget_usd: 100, loop_tool_calls: 5, runaway_calls: 3 });
    s.check('L15 settings save (chargeback, budget, thresholds)', r.status === 200, `HTTP ${r.status} ${r.json?.error || ''}`);
    r = await c.put('/api/llm/settings', { attribution: 'app.team', loop_tool_calls: 5, runaway_calls: 25 });
    s.check('L16 an attribution without scope is refused', r.status === 400, `HTTP ${r.status}`);
    ov = (await c.get(`/api/llm/overview?${q}`)).json?.overview;
    const custom = (4 * (10000 * 1 + 500 * 5)) / 1e6 + (2000 * 1 + 1000 * 3) / 1e6; // no cache prices: cached input at the input price
    s.check('L17 costs follow the custom prices', near(ov?.totals?.cost_usd, custom) && ov.unpriced_models.length === 0, `got ${ov?.totals?.cost_usd}, want ${custom}`);
    const teams = Object.fromEntries((ov?.attribution || []).map((g) => [g.key, g.calls]));
    s.check('L18 chargeback splits by app.team', teams['team-a'] === 4 && teams['team-b'] === 1, JSON.stringify(teams));
    r = await c.get('/api/llm/overview?range=1h');
    s.check('L19 the budget shows the month so far', r.json?.budget?.monthly_usd === 100 && r.json.budget.spent_usd > 0, JSON.stringify(r.json?.budget));

    r = await c.get(`/api/llm/runs?${q}`);
    const run = r.json?.runs?.find((x) => x.trace_id === tid);
    s.check('L20 the run is priced, the loop and the runaway are flagged', run && run.calls === 4 && run.tool_calls === 6 && run.flags.some((f) => f.startsWith('loop: search')) && run.flags.some((f) => f.startsWith('runaway')) && run.cost_usd > 0, JSON.stringify(run).slice(0, 240));

    // --- AI alert --------------------------------------------------------------
    const rule = { name: 'QA AI cost', kind: 'llm', op: '>', threshold: 0.001, window_s: 900, for_s: 0, severity: 'info', environment: '', enabled: false, config: { metric: 'cost', service: svc } };
    r = await c.post('/api/alerts/preview', rule);
    s.check('L21 an AI cost alert evaluates against the spans', r.status === 200 && r.json?.has_data !== false && r.json?.value > 0.001, JSON.stringify(r.json).slice(0, 200));
    r = await c.post('/api/alerts', rule);
    const alertId = r.json?.id;
    s.check('L22 an AI alert saves', r.status === 201 || r.status === 200, `HTTP ${r.status} ${r.json?.error || ''}`);
    if (alertId) s.onCleanup(() => c.del(`/api/alerts/${alertId}`));
    r = await c.post('/api/alerts/preview', { ...rule, config: { metric: 'uptime' } });
    s.check('L23 an unknown AI metric is refused', r.status === 400, `HTTP ${r.status}`);
  }

  // --- portal ------------------------------------------------------------------
  const { page, state } = await browser(s, c);
  {
    await visit(s, page, state, '/llm?range=1h', { expect: ['LLM overview', /Spend in the range/i, /Models/i], label: 'UI LLM overview', settle: 4000 });
    await visit(s, page, state, '/llm-runs?range=6h', { expect: ['Agent runs', /Runs shown/i], label: 'UI Agent runs', settle: 4000 });
    await visit(s, page, state, '/llm-prices', { expect: ['Prices and budget', 'claude-opus-5-5', /Charge costs back by/i], label: 'UI Prices and budget' });
    await visit(s, page, state, '/alerts/new', { expect: ['AI'], label: 'UI alert editor offers AI', shot: false });
  }
});
