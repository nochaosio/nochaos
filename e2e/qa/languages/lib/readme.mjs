// Generates <lang>/README.md (desk test) from lib/cases.mjs and the
// results/<method>/result.json files. Usage: node lib/readme.mjs [lang...]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS } from './cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);
const SHOTS = {
  '01-service-apm.png': 'Service row in APM > Services (environment qa-langs, 15 min)',
  '02-trace-work.png': 'Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present)',
  '03-error-group.png': 'Error group of the exception thrown in `/error`',
  '03-trace-error.png': 'Trace of `/error` marked as an error (no exception group)',
  '04-trace-logs.png': 'Logs > "Logs for this trace" (`trace_id:=` query opened from the trace)',
};

// result.json files written before the English translation carry Portuguese verdicts.
const LEGACY = { PASSOU: 'PASS', FALHOU: 'FAIL', 'PASSOU COM RESSALVAS': 'PASSED WITH NOTES' };
export const verdict = (v) => LEGACY[v] || v;

export function overall(r) {
  const v = Object.values(r.verdict).map(verdict);
  if (verdict(r.verdict.traces) === 'FAIL') return 'FAIL';
  if (v.includes('FAIL') || v.includes('PASSED WITH NOTES')) return 'PASSED WITH NOTES';
  return 'PASS';
}

for (const [lang, L] of Object.entries(LANGS)) {
  if (only.length && !only.includes(lang)) continue;
  const out = [];
  out.push(`# ${L.title}: instrumentation sending to nochaos (desk test)`, '');
  out.push('**Goal:** prove that a real HTTP app in ' + L.title + ' reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).', '');
  out.push('**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).', '');
  out.push('**App contract** (port 8080, Docker network `qa-langs-net`):', '');
  out.push('| Endpoint | Does | Log |', '| --- | --- | --- |');
  out.push('| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |');
  out.push('| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |', '');
  out.push('**Steps:** `./run.sh` (or `../run-all.sh ' + lang + '`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.', '');
  for (const [method, C] of Object.entries(L.cases)) {
    const f = join(ROOT, lang, 'results', method, 'result.json');
    out.push(`## ${method}: ${C.label}`, '');
    out.push(`**Instrumentation method:** ${C.how}`, '');
    out.push(`**Files:** ${C.files.map((x) => `[\`${x}\`](${x})`).join(', ')}`, '');
    if (!existsSync(f)) { out.push('**Verdict: NOT RUN** (no `result.json`).', ''); continue; }
    const r = JSON.parse(readFileSync(f, 'utf8'));
    const o = r.observed || {};
    out.push(`**Input:** ${r.sent.requests_ok} \`GET /work\` + ${r.sent.requests_error} \`GET /error\` = ${r.sent.total} requests, ${r.sent.total} log lines with the \`qa-work\` marker. Service \`${r.service}\`, environment \`${r.environment}\`, run at ${r.at.replace('T', ' ').slice(0, 19)} UTC.`, '');
    out.push('**Expected:** in APM ' + r.sent.total + ' requests (SERVER spans) with ' + r.sent.requests_error + ' errors; ' + r.sent.total + ' traces in search, ' + r.sent.requests_error + ' with an error; the `/work` trace with the downstream CLIENT span; one error group with ' + r.sent.requests_error + ' occurrences; metric series with `service_name`; ' + r.sent.total + ' log lines, all with `trace_id` and `span_id` that open the trace.', '');
    out.push('**Actual** (platform API):', '', '| Check | Result | Detail |', '| --- | --- | --- |');
    for (const [k, v] of Object.entries(r.checks)) out.push(`| ${k} | ${v.ok === null ? 'N/A' : v.ok ? 'ok' : '**failed**'} | ${String(v.detail ?? '').replace(/\|/g, '\\|').slice(0, 300)} |`);
    out.push('');
    const extra = [];
    if (o.red) extra.push(`RED: ${o.red.requests} req, ${o.red.errors} errors, rate ${(o.red.error_rate * 100).toFixed(0)}%, p50 ${o.red.p50_ms?.toFixed(2)} ms, p95 ${o.red.p95_ms?.toFixed(2)} ms`);
    if (o.trace_detail) extra.push(`spans of trace \`${o.trace_detail.trace_id}\`: ${o.trace_detail.spans.map((s) => `${s.kind} \`${s.op}\``).join(', ')}`);
    if (o.metrics?.length) extra.push(`metrics: ${o.metrics.map((m) => `\`${m}\``).join(', ')}`);
    if (o.logs) extra.push(`logs: ${o.logs.lines} lines, ${o.logs.with_trace_id} with trace_id, ${o.logs.with_span_id} with span_id, severities ${o.logs.severities.join('/')}`);
    if (o.error_groups?.length) extra.push(`error groups: ${o.error_groups.map((g) => `${g.type} "${g.message}" (${g.operation}) x${g.in_range}`).join('; ')}`);
    out.push(...extra.map((e) => `- ${e}`), '');
    out.push(`**Verdict: ${overall(r)}** (traces ${verdict(r.verdict.traces)}, metrics ${verdict(r.verdict.metrics)}, logs ${verdict(r.verdict.logs)}, log↔trace ${verdict(r.verdict.log_trace_correlation)}, error group ${verdict(r.verdict.error_group)})`, '');
    if (C.verdictNote) out.push(C.verdictNote, '');
    const shots = (r.shots || []).filter((s) => existsSync(join(ROOT, lang, 'results', method, s)));
    if (shots.length) {
      out.push('**Evidence:**', '');
      for (const s of shots) out.push(`${SHOTS[s] || s}:`, '', `![${s}](results/${method}/${s})`, '');
    }
    out.push(`Outputs: [result.json](results/${method}/result.json), [verify.log](results/${method}/verify.log), [traffic.txt](results/${method}/traffic.txt), [app.log](results/${method}/app.log)`, '');
  }
  if (L.notes) out.push('## Notes', '', L.notes, '');
  writeFileSync(join(ROOT, lang, 'README.md'), out.join('\n'));
  console.log(`${lang}/README.md`);
}
