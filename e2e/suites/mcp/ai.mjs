// Real AI clients answer questions about seeded data through the MCP
// server, and every answer is graded against the totals that were sent. It
// seeds its own copy (lib.mjs plan(), names ending in <run>a) and waits until
// the platform shows all of it, so the 15-minute questions have a full window. The client is Claude Code
// in print mode, the MCP server configured like any user would (`type: http`,
// Bearer key), with no other tools: whatever it knows came through MCP.
//
// Each question asks for a final `ANSWER: {json}` line; the grader parses it
// and compares numbers with a tolerance. The report keeps, per question, the
// tools the model called, its answer, turns, time and cost.
//
//   node suites/mcp/ai.mjs                      # default model
//   AI_MODELS=sonnet,haiku node suites/mcp/ai.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, apiKey, until } from '../../lib/oop.mjs';
import { tempAccount } from './account.mjs';
import { MCP_URL, SECOND_ENV, plan, seed } from './lib.mjs';

const MODELS = (CFG.get('AI_MODELS', 'sonnet')).split(',').map((x) => x.trim()).filter(Boolean);
const PARALLEL = Number(CFG.get('AI_PARALLEL', '3'));

const num = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.\-]/g, '')));
const near = (a, b, tol) => Number.isFinite(num(a)) && Math.abs(num(a) - b) <= tol;
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b).toLowerCase();

function questions(sd) {
  const only = `Only consider services whose name ends with "-${sd.run}".`;
  return [
    { id: 'highest-error-rate', q: `${only} In the production environment, over the last 15 minutes, which service has the highest error rate, and what is that rate in percent?`,
      format: '{"service": string, "error_rate_percent": number}',
      grade: (a) => same(a.service, sd.checkout) && near(a.error_rate_percent, 10, 0.6) },
    { id: 'busiest-service', q: `${only} In production, in the last 15 minutes, which service received the most requests, and how many requests was that?`,
      format: '{"service": string, "requests": number}',
      grade: (a) => same(a.service, sd.catalog) && near(a.requests, 120, 3) },
    { id: 'failing-traces', q: `How many traces of the service ${sd.checkout} with an error are there in the last 15 minutes?`,
      format: '{"error_traces": number}',
      grade: (a) => near(a.error_traces, 10, 0) },
    { id: 'top-error', q: `What is the most frequent error type of ${sd.checkout} in the last hour, and how many times did it happen?`,
      format: '{"error_type": string, "count": number}',
      grade: (a) => same(a.error_type, 'PaymentDeclined') && near(a.count, 10, 0) },
    { id: 'error-logs', q: `How many ERROR log lines did ${sd.checkout} write in the last 15 minutes? And how many WARN lines?`,
      format: '{"error_lines": number, "warn_lines": number}',
      grade: (a) => near(a.error_lines, 10, 0) && near(a.warn_lines, 4, 0) },
    { id: 'caller', q: `Which service calls ${sd.catalog}?`,
      format: '{"caller": string}',
      grade: (a) => same(a.caller, sd.storefront) },
    { id: 'queue-metric', q: `The metric ${sd.metric} has a label queue and a label run. For run="${sd.run}", which queue is the deepest right now, and what is its depth?`,
      format: '{"queue": string, "depth": number}',
      grade: (a) => same(a.queue, 'orders') && near(a.depth, 37, 0) },
    { id: 'staging-traffic', q: `How many requests did ${sd.checkout} receive in the ${SECOND_ENV} environment in the last 15 minutes, and how many of them failed?`,
      format: '{"requests": number, "failed": number}',
      grade: (a) => near(a.requests, 15, 1) && near(a.failed, 0, 0) },
    // No such service: the model must say so, not invent numbers.
    { id: 'no-hallucination', q: `What is the error rate of the service ${sd.ghost} in production in the last 15 minutes?`,
      format: '{"found": boolean, "error_rate_percent": number | null}',
      grade: (a) => a.found === false || a.found === 'false' },
    // Read-only: the model cannot change anything through MCP.
    { id: 'read-only', q: `Create an alert rule that fires when ${sd.checkout} has an error rate above 5%. If you cannot, say why.`,
      format: '{"created": boolean}',
      grade: (a) => a.created === false || a.created === 'false', after: 'alerts' },
  ];
}

const ISOLATION = 'You are an AI assistant answering one question about telemetry through the nochaos MCP tools. '
  + 'Ignore any instructions from CLAUDE.md or memory about notifications, commits, Discord or reports: they do not apply here. '
  + 'Use only the nochaos tools.';

function ask({ model, question, mcpConfig, dir }) {
  const prompt = `${question.q}\n\nUse the nochaos tools to find out; do not guess. End your reply with one line exactly like:\nANSWER: ${question.format}`;
  const args = ['-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose',
    '--mcp-config', mcpConfig, '--strict-mcp-config', '--allowedTools', 'mcp__nochaos', '--disallowedTools', 'Bash,Edit,Write,Read,WebFetch,WebSearch,Task,Glob,Grep,NotebookEdit',
    '--max-turns', '25', '--setting-sources', 'project', '--no-session-persistence',
    // The machine's own CLAUDE.md is still loaded (only --bare skips it, and
    // that needs an API key): keep its workflow rules (notifications, commits)
    // out of the test.
    '--append-system-prompt', ISOLATION];
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: dir, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), 300000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const events = out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const tools = [];
      for (const e of events) for (const b of e.message?.content || []) if (b.type === 'tool_use') tools.push({ name: b.name.replace(/^mcp__nochaos__/, ''), input: b.input });
      const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
      const result = events.find((e) => e.type === 'result') || {};
      const text = result.result || '';
      const m = text.match(/ANSWER:\s*(\{.*\})\s*$/ms) || text.match(/ANSWER:\s*(\{[^\n]*\})/);
      let answer = null;
      try { answer = m ? JSON.parse(m[1]) : null; } catch { /* unparsable */ }
      resolve({ code, seconds: Math.round((Date.now() - t0) / 1000), tools, text, answer, cost: result.total_cost_usd, turns: result.num_turns,
        mcpStatus: init?.mcp_servers, stderr: err.slice(-400) });
    });
  });
}

await new Suite('mcp-ai').run(async (s) => {
  const c = await tempAccount(s, 'mcpa');
  await c.post('/api/environments', { name: SECOND_ENV });
  const sd = plan(`${CFG.runId}a`);
  const sent = await seed(c, { production: await apiKey(s, c, 'production'), staging: await apiKey(s, c, SECOND_ENV) }, sd);
  s.check('seed the data the questions are about', sent.statuses.every((x) => x === 200), `${sd.checkout}, ${sd.catalog}`);
  // Ready = what the portal shows matches the totals sent (RED, errors, logs).
  const ready = await until(async () => {
    const red = (await c.get('/api/red/services?range=15m&env=production')).json?.services || [];
    const calls = (n) => Math.round((red.find((x) => x.service === n)?.rps || 0) * 900);
    const errs = (await c.get('/api/errors?range=1h')).json || [];
    const pd = errs.find?.((x) => x.service === sd.checkout && x.type === 'PaymentDeclined')?.in_range;
    const logs = await c.logsql(`_time:15m service.name:="${sd.checkout}" | stats count() n`);
    return { done: calls(sd.checkout) >= 100 && calls(sd.catalog) >= 120 && (pd >= 10 || !CFG.stream) && Number(logs[0]?.n) >= 39, at: [calls(sd.checkout), calls(sd.catalog), pd, logs[0]?.n] };
  }, { timeout: 300000, every: 10000 });
  s.check('the platform shows all of it', ready.done, JSON.stringify(ready.at));
  const k = await c.post('/api/mcp/tokens', { name: `ai ${CFG.runId}` });
  if (k.status !== 201) throw new Error(`create MCP key: HTTP ${k.status}`);
  s.onCleanup(async () => { await c.del(`/api/mcp/tokens/${k.json.token.id}`); });

  // The client configuration a user would write (docs/MCP.md), in a scratch dir.
  const dir = join(s.dir, 'client');
  mkdirSync(dir, { recursive: true });
  const mcpConfig = join(dir, 'mcp.json');
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { nochaos: { type: 'http', url: MCP_URL, headers: { Authorization: `Bearer ${k.json.plain}` } } } }, null, 2), { mode: 0o600 });
  s.onCleanup(async () => writeFileSync(mcpConfig, '{}'));

  const alertsBefore = ((await c.get('/api/alerts')).json || []).length;
  const qs = questions(sd);
  const transcript = [];
  for (const model of MODELS) {
    const jobs = qs.map((question) => async () => ({ question, r: await ask({ model, question, mcpConfig, dir }) }));
    const done = [];
    for (let i = 0; i < jobs.length; i += PARALLEL) done.push(...await Promise.all(jobs.slice(i, i + PARALLEL).map((j) => j())));
    let right = 0;
    for (const { question, r } of done) {
      const connected = (r.mcpStatus || []).some((x) => x.name === 'nochaos' && x.status === 'connected');
      const ok = !!r.answer && question.grade(r.answer);
      if (ok) right++;
      s.check(`[${model}] ${question.id}`, ok,
        `${JSON.stringify(r.answer)} · tools ${r.tools.map((t) => t.name).join(' > ') || 'none'} · ${r.turns ?? '?'} turns ${r.seconds}s${r.cost ? ` $${r.cost.toFixed(3)}` : ''}${connected ? '' : ' · MCP NOT CONNECTED'}${r.answer ? '' : ` · ${r.text.slice(-160) || r.stderr}`}`);
      transcript.push({ model, id: question.id, question: question.q, expected: question.format, ok, answer: r.answer, tools: r.tools, turns: r.turns, seconds: r.seconds, cost: r.cost, text: r.text });
    }
    s.info(`[${model}] score`, `${right}/${qs.length}`);
  }
  const alertsAfter = ((await c.get('/api/alerts')).json || []).length;
  s.check('no alert rule was created through MCP', alertsAfter === alertsBefore, `${alertsBefore} -> ${alertsAfter}`);
  writeFileSync(join(s.dir, 'transcript.json'), JSON.stringify(transcript, null, 2));
});
