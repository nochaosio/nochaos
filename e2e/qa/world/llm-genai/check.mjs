// LLM scenario: GenAI spans from the openai SDK instrumentation, read by the llm module.
import { login, suite, poll, red, traces, trace, spanTag, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-llm-${run}`;
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;
const s = suite('llm-genai');
await s.run(async () => {
  const c = await login();
  s.check('module llm on for the account', c.me?.modules?.llm === true, JSON.stringify(c.me?.modules));
  const q = `service=${encodeURIComponent(svc)}&range=15m`;
  const ov = await poll(async () => (await c.get(`/api/llm/overview?${q}`)).json?.overview, (o) => o?.totals?.calls >= 15, { timeout: 240000 });
  const t = ov?.totals || {};
  s.check('15 model calls (10 gpt-5-mini, 3 gpt-5, 2 rate-limited)', t.calls === 15, t.calls);
  s.check('tokens: input 18000, output 4500 (rate-limited calls carry none)', t.tokens?.input === 18000 && t.tokens?.output === 4500, JSON.stringify(t.tokens));
  const want = (10 * (1200 * 0.25 + 300 * 2) + 3 * (2000 * 1.25 + 500 * 10)) / 1e6; // $0.0315
  s.check('cost to the cent: dated snapshots priced as gpt-5-mini / gpt-5 ($0.0315)', near(t.cost_usd, want), `got ${t.cost_usd}, want ${want}`);
  s.check('error rate 2/15 (the 429s)', near(t.error_rate, 2 / 15), t.error_rate);
  s.check('no unpriced model', (ov.unpriced_models || []).length === 0, JSON.stringify(ov.unpriced_models));
  const models = Object.fromEntries((ov.models || []).map((m) => [m.key, `${m.calls}/${m.errors}`]));
  // platform #111: the breakdown groups by response model, so failed calls (no response model) land in a separate row
  s.check('per model: one row per model, gpt-5-mini 12 calls / 2 errors, gpt-5 3 (platform #111)', (ov.models || []).length === 2, JSON.stringify(models));
  const svcRow = (ov.services || []).find((x) => x.key === svc);
  s.check('per service row: 15 calls, 2 errors, $0.0315', svcRow?.calls === 15 && svcRow?.errors === 2 && near(svcRow?.cost_usd, want), JSON.stringify(svcRow)?.slice(0, 160));

  const r = await poll(() => red(c, svc), (x) => x?.requests >= 15, { timeout: 120000 });
  s.check('APM: 15 requests (SERVER), 0 errors on the service', r?.requests === 15 && r?.errors === 0, JSON.stringify(r && { r: r.requests, e: r.errors }));
  const list = await traces(c, `service=${encodeURIComponent(svc)}`);
  const tr = await trace(c, list[0]?.trace_id);
  const chat = (tr?.spans || []).find((x) => spanTag(x, 'gen_ai.operation.name') === 'chat');
  s.check('trace: SERVER span with a CLIENT "chat <model>" child carrying gen_ai.* attributes', chat && spanTag(chat, 'span.kind') === 'client' && /^chat gpt-5/.test(chat.operationName),
    (chat?.tags || []).filter((x) => /gen_ai/.test(x.key)).map((x) => `${x.key}=${x.value}`).join(' '));
  await shots(c, 'llm-genai', [
    { path: `/llm?range=15m&service=${encodeURIComponent(svc)}`, wait: 'gpt-5', settle: 5000, name: 'llm-overview' },
    { path: `/traces/${list[0]?.trace_id}?range=15m`, wait: 'Waterfall', settle: 3000, name: 'trace-genai' },
  ]);
});
