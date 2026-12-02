// Logs > Log patterns, scenario 01: 50 lines become 3 templates with exact counts on screen.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, waitPatterns } from '../../_data.mjs';

const svc = name('lp');
await scenario(import.meta.url, {
  title: 'Logs > Log patterns: three templates with exact counts',
  objetivo: 'Someone who opens Log patterns sees the lines grouped into templates with the variable parts masked and counts/percentages that match what was sent.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Flink log-patterns job running'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-lp`', 'Wait for the templates in the API (up to 5 min)', 'Open Logs > Log patterns (15 min)', 'Type the service in "Search templates or services"', 'Check the 3 rows, counts, percentages, severity and the mask chips'],
  entrada: '- 30 x `user <n> logged in from <ip>` (INFO)\n- 15 x `payment <n> failed: timeout after <n> ms` (ERROR)\n- 5 x `cache miss for key product:<n>` (WARN)',
  esperado: ['3 rows in the table', 'counts 30 / 15 / 5 and 60% / 30% / 10%', 'Severities Info / Error / Warn', 'Template with `ip`/`num` chips (no raw numbers)', 'KPI Log lines = sum from the API'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const w = await waitPatterns(c, svc, { until });
  f.check('API: 3 templates 30/15/5', w.ps.length === 3 && w.login?.count === 30 && w.pay?.count === 15 && w.miss?.count === 5, w.ps.map((p) => `${p.count}x ${p.template}`).join(' | '));
  const t = await f.desk('/log-patterns?range=15m');
  await t.type('Search templates or services', svc);
  await t.see(['logged in', 'payment', 'cache miss'], { timeout: 30000 });
  const n = await t.rows();
  f.ui('table with 3 templates', n === 3, `${n} rows`);
  const rows = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ')));
  const row = (re) => rows.find((r) => re.test(r)) || '';
  f.ui('login: 30 (60%), Info', /\b30\b/.test(row(/logged in/)) && /60(\.0)?%/.test(row(/logged in/)) && /Info/.test(row(/logged in/)), row(/logged in/));
  f.ui('payment: 15 (30%), Error', /\b15\b/.test(row(/payment/)) && /30(\.0)?%/.test(row(/payment/)) && /Error/.test(row(/payment/)), row(/payment/));
  f.ui('cache: 5 (10%), Warn', /\b5\b/.test(row(/cache miss/)) && /10(\.0)?%/.test(row(/cache miss/)) && /Warn/.test(row(/cache miss/)), row(/cache miss/));
  f.ui('default order: most frequent first', /logged in/.test(rows[0] || '') && /payment/.test(rows[1] || ''), rows.map((r) => r.slice(0, 30)).join(' | '));
  const chips = await t.page.$$eval('#main table tbody tr:first-child td.first span[title]', (xs) => xs.map((x) => x.innerText));
  f.ui('login template masked with chips (num/ip)', chips.includes('ip') || chips.includes('*'), chips.join(','));
  f.ui('no raw id/IP in the template', !/10\.1\.\d+\.\d+|\b10\d\d\b/.test(rows[0] || ''), (rows[0] || '').slice(0, 80));
  const kp = await t.text();
  f.ui('KPIs: Patterns 3 in 1 service, Log lines 50', /PATTERNS\s*3 in 1 service/i.test(kp) && /LOG LINES\s*50\b/i.test(kp), kp.split('\n').slice(4, 12).join(' / '));
  await t.shot('tres-templates', { selector: '#main table' }, 'The 3 templates with counts and percentages');
  t.clean();
});
