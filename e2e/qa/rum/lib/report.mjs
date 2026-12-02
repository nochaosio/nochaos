// Rewrites, from each results/result.json, the "Actual result" section of the
// apps' README.md (between the <!-- result --> and <!-- /result --> markers)
// and the matrix in qa/rum/README.md (between <!-- matrix -->).
//   node qa/rum/lib/report.mjs
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QA_RUM } from './harness.mjs';

const cell = (v) => {
  if (v === null || v === undefined) return '—';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 220);
};
const mark = (c) => (c.ok ? 'ok' : c.soft ? 'caveat' : 'FAIL');

function section(r) {
  const lines = [];
  lines.push(`Run \`${r.run}\` at ${r.started_at.replace('T', ' ').slice(0, 19)} UTC, ${r.seconds} s, account \`${r.account?.id}\` (plan ${r.account?.plan}, replay ${r.account?.replay ? 'yes' : 'no'}).`);
  lines.push('');
  lines.push(`**Verdict: ${r.verdict}** (${r.passed} ok, ${r.failed} failures, ${r.warnings} caveats).`);
  if (r.machine_network_retries) lines.push(`\nVisits redone because of ERR_NETWORK_CHANGED on the test machine: ${r.machine_network_retries}.`);
  if (r.login_rate_limited) lines.push(`\nLogin got 429 (rate limit) ${r.login_rate_limited} time(s) and was retried.`);
  lines.push('');
  lines.push('| Check | Expected | Got | Result |');
  lines.push('| --- | --- | --- | --- |');
  for (const c of r.checks) lines.push(`| ${cell(c.name)} | ${cell(c.expected)} | ${cell(c.got)} | ${mark(c)}${c.where && !c.ok ? ` (\`${c.where}\`)` : ''} |`);
  if (Object.keys(r.collector_responses || {}).length) {
    lines.push('');
    lines.push(`Collector responses seen by the browser: ${Object.entries(r.collector_responses).map(([k, v]) => `\`${k}\` × ${v}`).join(', ')}.`);
  }
  if (r.evidence?.length) {
    lines.push('');
    lines.push('Evidence (cropped screenshots):');
    lines.push('');
    for (const e of r.evidence) lines.push(`- [${e.replace('results/', '')}](${e})`);
  }
  lines.push('');
  lines.push('Full data (oracle, API responses): [results/result.json](results/result.json).');
  return lines.join('\n');
}

const dirs = [...readdirSync(join(QA_RUM, 'apps')).map((d) => join(QA_RUM, 'apps', d)), join(QA_RUM, 'ui-sweep')];
const rows = [];
for (const dir of dirs) {
  const rf = join(dir, 'results', 'result.json');
  const md = join(dir, 'README.md');
  if (!existsSync(rf)) continue;
  const r = JSON.parse(readFileSync(rf, 'utf8'));
  rows.push(r);
  if (!existsSync(md)) continue;
  const text = readFileSync(md, 'utf8');
  const re = /<!-- result -->[\s\S]*<!-- \/result -->/;
  if (!re.test(text)) continue;
  writeFileSync(md, text.replace(re, `<!-- result -->\n${section(r)}\n<!-- /result -->`));
  console.log(`${r.app}: ${r.verdict}`);
}
const top = join(QA_RUM, 'README.md');
if (existsSync(top)) {
  const t = readFileSync(top, 'utf8');
  const re = /<!-- matrix -->[\s\S]*<!-- \/matrix -->/;
  const failedNames = (r) => r.checks.filter((c) => !c.ok).map((c) => `${c.soft ? '(c) ' : ''}${c.name}`).join('; ');
  const table = ['| App | Title | Verdict | ok / failures / caveats | What failed |', '| --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| [${r.app}](${r.app === 'ui-sweep' ? 'ui-sweep' : `apps/${r.app}`}/README.md) | ${r.title} | **${r.verdict}** | ${r.passed} / ${r.failed} / ${r.warnings} | ${cell(failedNames(r)) || '—'} |`)].join('\n');
  if (re.test(t)) writeFileSync(top, t.replace(re, `<!-- matrix -->\n${table}\n<!-- /matrix -->`));
}
