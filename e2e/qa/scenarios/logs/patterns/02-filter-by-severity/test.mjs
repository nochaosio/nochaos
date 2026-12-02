// Logs > Log patterns, scenario 02: the All/Error/Warn/Info buttons filter the templates.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, waitPatterns } from '../../_data.mjs';

const svc = name('lpsev');
await scenario(import.meta.url, {
  title: 'Logs > Log patterns: filter by severity',
  objetivo: 'The severity buttons of the Patterns card keep only the templates of that level; the filter should stay in the URL so the view can be shared.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-lpsev`', 'Open Log patterns and search for the service', 'Click "Error"', 'Click "Warn"', 'Click "All"', 'Reload the page with "Error" on'],
  entrada: '- 3 templates: login INFO 30, payment ERROR 15, cache WARN 5',
  esperado: ['Error: 1 row (payment, 15)', 'Warn: 1 row (cache, 5)', 'All: 3 rows', 'API `severity=error` returns the same template', 'URL keeps the filter (UX note if not)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const w = await waitPatterns(c, svc, { until });
  f.check('API: 3 templates', w.ps.length === 3, `${w.ps.length}`);
  const e = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&severity=error`);
  f.check('API severity=error: only the payment one', (e.json?.patterns || []).length === 1 && e.json.patterns[0].id === w.pay?.id, `${e.json?.patterns?.length}`);
  const t = await f.desk('/log-patterns?range=15m');
  await t.type('Search templates or services', svc);
  await t.see('cache miss', { timeout: 30000 });
  await t.click('Error', { within: '#main .segmented', exact: true });
  await t.notSee('logged in', { label: 'Error hides the INFO template' });
  let n = await t.rows();
  f.ui('Error: 1 row, the payment one with 15', n === 1 && /payment/.test(await t.text()), `${n} rows`);
  await t.shot('sev-error', { selector: '#main table' }, 'Error filter: only the payment template');
  await t.click('Warn', { within: '#main .segmented', exact: true });
  await t.see('cache miss'); await t.notSee('payment', { label: 'Warn hides the payment one' });
  n = await t.rows();
  f.ui('Warn: 1 row', n === 1, `${n} rows`);
  await t.click('All', { within: '#main .segmented', exact: true });
  await t.see(['logged in', 'payment', 'cache miss']);
  f.ui('All: 3 rows back', (await t.rows()) === 3);
  await t.click('Error', { within: '#main .segmented', exact: true });
  const url = decodeURIComponent(t.url().search);
  const inUrl = /severity=error/i.test(url) && url.includes(svc);
  f.uxc('severity filter and search stay in the URL (shareable link)', inUrl, url);
  if (!inUrl) f.bug({ sev: 'low', title: 'Log patterns: filters (severity, service, search, order) do not go to the URL', detail: 'When filtering, the URL keeps only `range`; reloading or sharing the link loses the filter. The states are local useState in apps/portal/src/pages/LogPatterns.jsx (service, severity, sort, search). Datadog/New Relic keep the query in the URL.' });
  t.clean();
});
