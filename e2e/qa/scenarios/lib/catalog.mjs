// Catalog of qa/scenarios (README.md): menu item -> scenario -> verdict, built from the result.json files.
// The verdict is shown and tallied as result.json has it (qa/features/lib/qa.mjs owns the wording).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from './scenario.mjs';

const dirs = execSync(`find ${ROOT} -name test.mjs -not -path '*/lib/*'`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  .map((p) => p.replace(/\/test\.mjs$/, '').slice(ROOT.length + 1)).sort();
const MENU = JSON.parse(readFileSync(join(ROOT, 'lib', 'menu.json'), 'utf8'));
// Results written before the reports switched to English carry Portuguese verdicts;
// show them with the current wording until the scenario runs again.
const LEGACY = { 'PASSOU': 'PASSED', 'PASSOU COM RESSALVAS': 'PASSED WITH NOTES', 'FALHOU': 'FAILED', 'BLOQUEADO': 'BLOCKED' };
const tally = {}; const byItem = new Map();
for (const d of dirs) {
  const parts = d.split('/'); const item = parts.slice(0, -1).join('/');
  const f = join(ROOT, d, 'results', 'result.json');
  const r = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  const title = r?.title || parts.at(-1);
  const v = r ? (LEGACY[r.verdict] || r.verdict || 'NO VERDICT') : 'NOT RUN';
  tally[v] = (tally[v] || 0) + 1;
  if (!byItem.has(item)) byItem.set(item, []);
  byItem.get(item).push(`| ${parts.at(-1).slice(0, 2)} | [${title.replace(/^.*?: /, '')}](${d}/README.md) | **${v}** | ${r ? `${r.passed} ok, ${r.failed} failed, ${r.warnings} notes` : '-'} | ${r?.bugs?.length || 0} | ${r ? r.at.slice(0, 16).replace('T', ' ') : '-'} |`);
}
const sections = [...byItem].map(([item, rows]) => `### ${MENU[item] || item}\n\n| # | Scenario | Verdict | Checks | Defects | Run (UTC) |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`);
const md = `# qa/scenarios: individual scenarios per menu item

Each portal menu item has several scenarios, one per folder
(\`<area>/<item>/<NN-name>/\`), each with a \`test.mjs\` and a desk-test
\`README.md\` (goal, preconditions, steps, input, expected, actual, verdict,
screenshots). A scenario runs alone, in its own process, with its own data
(names carry the RUN_ID) and does what a manual tester does: opens the page,
clicks, types, checks what changed on screen and in the URL, and cross-checks
with the API.

It complements \`qa/features/\` (one view per page: data, themes, phone, timings).
Defects found: [FINDINGS.md](FINDINGS.md).

The scenarios and this catalog are in English. Per-scenario reports written
before the switch still show Portuguese titles and checks; reports regenerate
in English on the next run.

\`\`\`
qa/scenarios/run.sh                      # all (3 in parallel), cleans up the account and regenerates this catalog
qa/scenarios/run.sh apm/traces           # the scenarios of one item
qa/scenarios/run.sh apm/traces/03        # one scenario
node qa/scenarios/apm/traces/03-*/test.mjs   # directly (creates its own key in the qa-scn environment)
\`\`\`

Account \`e2e-tests\` (Pro plan), keys in the \`qa-scn\` environment (created and
deleted by the run). Verdict criteria are the same as in qa/features: **FAILED**
when a number differs from what was sent, the page breaks or the API answers 5xx;
**PASSED WITH NOTES** with UX notes or a recorded UX defect; **BLOCKED** when the
module is turned off for the account.

Totals: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ')} (${dirs.length} scenarios in ${byItem.size} menu items).

${sections.join('\n')}`;
writeFileSync(join(ROOT, 'README.md'), md);
console.log(md.split('\n').find((l) => l.startsWith('Totals')));
