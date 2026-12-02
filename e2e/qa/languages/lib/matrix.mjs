// Reads every */results/*/result.json and prints the matrix in Markdown.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rows = [];
for (const lang of readdirSync(ROOT)) {
  const rd = join(ROOT, lang, 'results');
  if (!existsSync(rd)) continue;
  for (const m of readdirSync(rd)) {
    const f = join(rd, m, 'result.json');
    if (existsSync(f)) rows.push(JSON.parse(readFileSync(f, 'utf8')));
  }
}
const o = (r) => r.observed || {};
// result.json files written before the English translation carry Portuguese verdicts.
const LEGACY = { PASSOU: 'PASS', FALHOU: 'FAIL', 'PASSOU COM RESSALVAS': 'PASSED WITH NOTES' };
const v = (x) => LEGACY[x] || x;
console.log('| Language | Method | Service | Req (SERVER) | Errors | Traces | Metrics | Logs | Log↔trace | Error group |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of rows.sort((a, b) => `${a.lang}${a.method}`.localeCompare(`${b.lang}${b.method}`))) {
  const l = o(r).logs;
  console.log(`| ${r.lang} | ${r.method} | \`${r.service}\` | ${o(r).red?.requests ?? 0}/${r.sent.total} | ${o(r).red?.errors ?? 0}/${r.sent.requests_error} | ${v(r.verdict.traces)} | ${v(r.verdict.metrics)} | ${v(r.verdict.logs)}${l ? ` (${l.lines}/${r.sent.total})` : ''} | ${v(r.verdict.log_trace_correlation)}${l ? ` (${l.with_trace_id}/${l.lines})` : ''} | ${v(r.verdict.error_group)} |`);
}
