// Writes qa/languages/README.md: how to run + language x method matrix from
// the result.json files. Usage: node lib/index.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS } from './cases.mjs';
// result.json files written before the English translation carry Portuguese verdicts.
const LEGACY = { PASSOU: 'PASS', FALHOU: 'FAIL', 'PASSOU COM RESSALVAS': 'PASSED WITH NOTES' };
const verdict = (v) => LEGACY[v] || v;
const overall = (r) => {
  const v = Object.values(r.verdict).map(verdict);
  if (verdict(r.verdict.traces) === 'FAIL') return 'FAIL';
  return v.includes('FAIL') || v.includes('PASSED WITH NOTES') ? 'PASSED WITH NOTES' : 'PASS';
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGLIB = {
  'python/auto': 'logging + logging instrumentation', 'python/manual': 'logging + `LoggingHandler`', 'python/collector-gateway': 'logging (via gateway)',
  'nodejs/auto': 'pino (pino instrumentation)', 'typescript/manual': 'winston (instrumentation-winston)', 'java/auto': 'Logback (agent)',
  'java/manual': 'Logback `OpenTelemetryAppender`', 'dotnet/auto': 'ILogger (auto-instrumentation)', 'go/manual': 'slog + `otelslog` (`*Context`)',
  'go/ebpf-beyla': 'does not export logs', 'php/auto': 'Monolog + OTel handler', 'ruby/auto': 'Logger + `instrumentation-logger`',
  'rust/manual': '`tracing` + `appender-tracing`', 'cpp/manual': 'Logs API (`logger->Info`)',
};
const rows = [];
for (const [lang, L] of Object.entries(LANGS)) for (const [m, C] of Object.entries(L.cases)) {
  const f = join(ROOT, lang, 'results', m, 'result.json');
  rows.push({ lang, title: L.title, m, C, r: existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null });
}
const cell = (v) => ({ PASS: 'PASS', FAIL: '**FAIL**', 'PASSED WITH NOTES': 'CAVEAT', 'N/A': 'N/A' }[verdict(v)] || v);
const o = [];
o.push('# qa/languages: the 10 languages sending to nochaos', '');
o.push('Each folder has a real HTTP app in Docker (HTTP downstream, Redis when the language has a ready-made instrumentation, error endpoint, logs), instrumented the way a customer would do it, and a desk test (`README.md`) with input, expected, actual, verdict and cropped screenshots. The numbers come from the platform API (`lib/verify.mjs`), not from the UI.', '');
o.push('```sh', './run-all.sh                 # all cases; creates and revokes the qa-langs environment key', './run-all.sh python java     # only some folders', 'KEEP_KEY=1 ./run-all.sh      # keeps the key to rerun', 'node lib/readme.mjs && node lib/index.mjs   # regenerates the READMEs from the result.json files', '```', '');
o.push('Account `boutique-k8s` (Business), environment `qa-langs`, credentials read at run time from `results/preprod/accounts.json` (no secret here). Each case sends **20 `GET /work` + 5 `GET /error`** and writes **25 log lines** with the `qa-work` marker; the service name carries the `RUN_ID` so the count is exact.', '');
o.push('## Matrix', '');
o.push('| Language | Method | Traces (25 req, 5 errors) | Metrics | Logs (25) | Log↔trace (`trace_id` in logs) | Error group | Verdict |');
o.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { lang, title, m, C, r } of rows) {
  if (!r) { o.push(`| [${title}](${lang}/) | ${C.label} | not run | | | | | |`); continue; }
  const ob = r.observed || {};
  const l = ob.logs;
  o.push(`| [${title}](${lang}/) | ${m}: ${C.label} | ${cell(r.verdict.traces)} (${ob.red?.requests ?? 0}/25, ${ob.red?.errors ?? 0}/5) | ${cell(r.verdict.metrics)} | ${cell(r.verdict.logs)}${l ? ` (${l.lines}/25)` : ''} | ${cell(r.verdict.log_trace_correlation)}${l ? ` (${l.with_trace_id}/${l.lines})` : ''} | ${cell(r.verdict.error_group)} | **${overall(r)}** |`);
}
o.push('', 'CAVEAT = it worked, but with defect D2 from [FINDINGS.md](FINDINGS.md) (one failure becomes two error groups). The .NET FAIL is about content, not count: the group has the 5 occurrences, but without the exception type (D6). Language outside the main list: none (all 10 ran; Kotlin was not needed).', '');
o.push('## Which SDKs put `trace_id`/`span_id` in the logs', '');
o.push('Basis for the future logs↔traces correlation. "Yes" = 100% of the 25 lines with both fields, and the `trace_id` opens the trace in the API.', '');
o.push('| Language / method | Log library | trace_id + span_id |', '| --- | --- | --- |');
for (const { lang, title, m, r } of rows) {
  const l = r?.observed?.logs;
  const v = !r ? 'not run' : !l ? 'N/A (no logs)' : l.lines && l.with_trace_id === l.lines && l.with_span_id === l.lines ? `yes (${l.with_trace_id}/${l.lines})` : `**no** (${l.with_trace_id}/${l.lines})`;
  o.push(`| ${title} ${m} | ${LOGLIB[`${lang}/${m}`] || ''} | ${v} |`);
}
o.push('', '## Structure', '');
o.push('```', 'lib/common.sh     network, downstream (nginx), Redis, curl client, run_case (app -> traffic -> flush -> verify)', 'lib/verify.mjs    checks through the API + cropped screenshots (qa/lib/shot.mjs) -> results/<method>/result.json', 'lib/key.mjs       creates/revokes the environment key (ledger with ids only, outside the repo)', 'lib/session.mjs   login reusing the session (the portal blocks the IP after failures, see FINDINGS D4)', 'lib/cases.mjs     what each case does (README text)', '<language>/       app(s), Dockerfile(s), run.sh, README.md (desk test), results/', '```', '');
o.push('Defects, documentation gaps and improvements: [FINDINGS.md](FINDINGS.md). Cross-cutting evidence: [evidence-error-groups-timeline.txt](evidence-error-groups-timeline.txt), [evidence-f1-lost-error-groups.txt](evidence-f1-lost-error-groups.txt).', '');
writeFileSync(join(ROOT, 'README.md'), o.join('\n'));
console.log('README.md');
