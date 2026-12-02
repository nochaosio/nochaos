// Matrix feature -> subfeature -> verdict (qa/features/README.md) built from the result.json files.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { FEATURES } from './qa.mjs';

const dirs = execSync(`find ${FEATURES} -name test.mjs -not -path '*/lib/*'`, { encoding: 'utf8' }).trim().split('\n').map((p) => p.replace(/\/test\.mjs$/, '').slice(FEATURES.length + 1)).sort();
const NAMES = { overview: 'Overview', apm: 'APM', logs: 'Logs', metrics: 'Metrics', events: 'Events', infra: 'Infrastructure', slos: 'Reliability (SLOs)', alerts: 'Alerts', heartbeats: 'Heartbeats', frontend: 'Frontend (RUM)', schema: 'Telemetry (Schema changes)', settings: 'Settings', access: 'Access', 'ai-mcp': 'Settings > AI / MCP' };
// result.json files written before the English harness carry Portuguese verdicts: map them so the tally stays one set of labels.
const LEGACY = { PASSOU: 'PASSED', 'PASSOU COM RESSALVAS': 'PASSED WITH NOTES', FALHOU: 'FAILED', BLOQUEADO: 'BLOCKED' };
const rows = []; const tally = {};
for (const d of dirs) {
  const f = join(FEATURES, d, 'results', 'result.json');
  const r = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  const [feat, ...sub] = d.split('/');
  const v = r ? (LEGACY[r.verdict] || r.verdict) : 'NOT RUN';
  tally[v] = (tally[v] || 0) + 1;
  rows.push(`| ${NAMES[feat] || feat} | ${sub.join('/') || '-'} | **${v}** | ${r ? `${r.passed} ok, ${r.failed} failures, ${r.warnings} notes` : '-'} | ${r?.bugs?.length || 0} | [${d}/](${d}/README.md) |`);
}
const md = `# qa/features: portal feature matrix

One desk-check test per feature and subfeature of the nochaos menu.
Each has a \`test.mjs\` (sends known data, checks the API and the screen, takes
cropped screenshots) and a \`README.md\` (objective, preconditions, steps, input,
expected, actual, verdict, evidence). Defects and improvements:
[FINDINGS.md](FINDINGS.md). Results of round 1: [round-1-results.md](round-1-results.md).

\`\`\`
qa/features/run.sh                    # all (5 in parallel), cleans the account and regenerates this matrix
qa/features/run.sh apm/traces logs    # some folders
node qa/features/apm/traces/test.mjs  # one test on its own (creates its own key)
\`\`\`

Besides the data, each test checks: JavaScript and console errors, failing API
calls, the loading state, the empty state, time until the screen is usable, a
390 px phone (no horizontal scroll) and both themes (\`kanagawa\` dark and
\`catppuccin-latte\` light). Account \`e2e-tests\` (Pro plan); keys in the
\`qa-feat\` environment, which the run creates and deletes.

Verdict criterion: **FAILED** when a number in the API or on screen differs from
what was sent, a screen breaks or the API answers 5xx; **PASSED WITH NOTES** when
there are only UX notes (console, 4xx, slowness, phone) or a recorded UX defect;
**BLOCKED** when the feature cannot be exercised (module off, platform down).

Per-test reports (\`<feature>/README.md\`) and \`result.json\` files written before
the harness was translated are still in Portuguese; they regenerate in English on
the next run. The matrix maps the old Portuguese verdicts to the English ones.

Totals: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ')} (${dirs.length} tests).

| Feature | Subfeature | Verdict | Checks | Defects | Desk-check test |
|---|---|---|---|---|---|
${rows.join('\n')}

## History of the 2026-11-05 runs (what the final matrix does not show)

The matrix is the latest run of each test. Earlier runs on the same day failed
because of real platform problems, which recovered on their own and are in
[FINDINGS.md](FINDINGS.md):

- \`apm/errors\` (run \`q6aecf987\`) and the SRE persona (2 runs): error groups
  stalled from 21:31 to ~22:04 UTC and again from 22:05 on (F3).
- \`logs/patterns\` (runs \`q6aecf987\` and \`q6aecfef4\`) and \`settings/usage\`
  (run \`q6aecfef4\`): log patterns and usage meter stalled (F4).
- 20 tests of run \`q6aecfdae\`: HTTP 500 on login and \`/api/me\` at 22:07 UTC (F7).
- The whole run \`q6aecf5f4\`: login 429 from an IP lockout (F5).
- \`apm/traces\` (run \`q6aecf987\`): trace detail 404 right after the search (F8;
  the test now measures the delay instead of failing).
`;
writeFileSync(join(FEATURES, 'README.md'), md);
console.log(md.split('\n').filter((l) => l.startsWith('Totals')).join(''));
