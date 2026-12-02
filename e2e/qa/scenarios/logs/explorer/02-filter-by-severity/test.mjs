// Logs > Log explorer, scenario 02: level chips filter by severity (phone).
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs } from '../../_data.mjs';

const svc = name('sev');
await scenario(import.meta.url, {
  title: 'Logs > Log explorer: filter by severity',
  objetivo: 'The Error/Warning chips filter the lines by severity, a second tap undoes it, and choosing two levels shows both (like facets in Datadog/New Relic).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send the 50 lines (30 INFO, 15 ERROR, 5 WARN)', 'Open the explorer filtered by the service', 'Tap "Error"', 'Tap "Error" again', 'Tap "Warning"', 'With "Warning" on, tap "Error"'],
  entrada: '- `qa-s-<RUN>-sev`: 30 INFO, 15 ERROR, 5 WARN',
  esperado: ['Error: 15 lines, URL with `severity_text`', 'Undo: 50', 'Warning: 5', 'Warning + Error: 20 (union of the levels)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const all = await until(async () => { const r = await c.logsql(`_time:15m service.name:="${svc}"`); return { done: r.length >= 50, n: r.length }; }, { timeout: 180000 });
  f.check('API: 50 lines', all.n === 50, `${all.n}`);
  const t = await f.desk(`/logs?q=${encodeURIComponent(`service.name:="${svc}"`)}&range=15m`, { mobile: true });
  await t.see('50 logs', { timeout: 45000 });
  const chip = (x) => t.click(x, { within: '#main .mx-chips', exact: true });
  const count = async (want, label) => { await t.see(`${want} logs`, { label: `${label}: volume ${want} logs`, timeout: 20000 }); const n = await t.rows('#main .mx-logs > li'); f.ui(`${label}: ${want} lines in the list`, n === want, `${n} lines`); };
  await chip('Error');
  await count(15, 'Error');
  t.expectUrl(/severity_text/);
  const pressed = await t.page.$eval('#main .mx-chips button.lvl-error', (b) => b.getAttribute('aria-pressed')).catch(() => null);
  f.ui('Error chip selected (aria-pressed)', pressed === 'true', pressed);
  await t.notSee('logged in', { label: 'Error hides the INFO lines' });
  await t.shot('nivel-error', { selector: '#main .mx', maxHeight: 900 }, 'Error chip: only the 15 payment lines');
  await chip('Error');
  await count(50, 'Error undone');
  await chip('Warning');
  await count(5, 'Warning');
  await chip('Error');
  const txt = await t.text();
  const m = /([\d,.]+) logs/.exec(txt.replace(/newest/g, ''));
  const n = await t.rows('#main .mx-logs > li');
  const ok = n === 20;
  f.ui('Warning + Error: 20 lines (union)', ok, `${n} lines; volume ${m?.[1]}; URL ${decodeURIComponent(t.url().search)}`);
  if (!ok) f.bug({ sev: 'medium', title: 'Log explorer (phone): two level chips combine with AND and the list is empty', detail: `With Warning on, tapping Error produces \`severity_text:~error AND (severity_text:~warn AND (...))\`: ${n} lines instead of 20 (5 WARN + 15 ERROR). Datadog/New Relic use OR between values of the same facet. Cause: toggleLevel in apps/portal/src/lib/explore.js nests each level with AND.` });
  await t.shot('nivel-dois', { selector: '#main .mx', maxHeight: 700 }, 'Warning + Error on');
  const js = t.state.errors.filter((e) => /setCursor/.test(e));
  if (js.length) f.bug({ sev: 'low', title: 'Chart (TimeChart) throws JS exception "Cannot read properties of null (reading \'style\')" when it unmounts', detail: 'In the phone Log explorer, when the volume becomes empty after tapping a chip, the uPlot setCursor hook runs with the tooltip already unmounted (tip.current null). Cause: apps/portal/src/components/TimeChart.jsx:165-168 uses `el.style` without checking for null.' });
  t.clean();
});
