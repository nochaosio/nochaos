// Alerts, scenario 04: switching the rule type in the editor (APM -> Logs -> Metrics -> Heartbeat -> APM)
// shows the right fields and the summary validation follows; nothing is saved.
import { scenario } from '../../lib/scenario.mjs';
import { name } from '../../lib/data.mjs';
import { disabled, summary } from '../_data.mjs';

const rule = name('troca-tipo'); const slug = `${name('job')}`.toLowerCase();
await scenario(import.meta.url, {
  title: 'Alerts: switching the rule type in the editor keeps the form valid',
  objetivo: 'Switching between APM, Logs, Metrics and Heartbeat in the editor swaps the fields, resets the condition to the type defaults, and the summary says exactly what is missing (without letting an invalid rule be saved).',
  pre: ['Account signed in as admin'],
  passos: ['Open `/alerts/new` and type the name', 'APM with no service: summary "Pick a service." and "Create alert" disabled', 'Click "Logs": "LogsQL filter" appears; summary "Write a query."', 'Type a filter; then a filter with a pipe', 'Click "Metrics": "PromQL query" appears', 'Click "Heartbeat": "Slug" and "Expected at least every" appear, the threshold goes away; type the slug', 'Go back to "APM" and type `abc` in the threshold'],
  entrada: `- Name \`qa-s-<RUN>-troca-tipo\`\n- Logs: \`"qa-s" AND "timeout"\`, then \`"qa-s" | stats count()\`\n- Heartbeat: slug \`qa-s-<RUN>-job\``,
  esperado: ['APM: "Pick a service.", Create disabled', 'Logs: "Write a query."; with a filter: "Alert when log lines matching ... > 100 over 5 min for 2 min"; with a pipe: "pipes are not allowed"', 'Metrics: PromQL field with the query kept', 'Heartbeat: no Threshold field; "is silent for more than 1 hour"', 'APM again: "Threshold (%)" = 5; `abc` -> "The threshold must be a number."', 'No rule created'],
}, async (f) => {
  const c = await f.signIn();
  const t = await f.desk('/alerts/new');
  await t.see('1. What to watch');
  await t.type('Checkout error rate', rule, { label: 'type the name' });
  let s = await summary(t.page);
  f.ui('APM with no service: "Pick a service."', s.includes('Pick a service.'), s.slice(0, 120));
  f.ui('"Create alert" disabled', (await disabled(t.page, 'Create alert')) === true);
  f.ui('"Test against current data" disabled', (await disabled(t.page, 'Test against current data')) === true);
  await t.click('Logs', { within: '#main form .segmented', exact: true });
  await t.see('LogsQL filter', { label: '"LogsQL filter" field appears' });
  s = await summary(t.page);
  f.ui('empty Logs: "Write a query."', s.includes('Write a query.'), s.slice(0, 120));
  await t.type('textarea', '"qa-s" AND "timeout"', { label: 'type the LogsQL filter' });
  s = await summary(t.page);
  f.ui('logs summary with the type defaults (> 100 over 5 min for 2 min)', s.includes('Alert when log lines matching "qa-s" AND "timeout" > 100 over 5 min for 2 min.'), s.slice(0, 200));
  f.ui('Create enabled with a valid filter', (await disabled(t.page, 'Create alert')) === false);
  await t.type('textarea', '"qa-s" | stats count()', { label: 'type a filter with a pipe' });
  s = await summary(t.page);
  f.ui('pipe rejected in the summary', /pipes are not allowed/.test(s), s.slice(0, 160));
  f.ui('Create disabled with a pipe', (await disabled(t.page, 'Create alert')) === true);
  await t.click('Metrics', { within: '#main form .segmented', exact: true });
  await t.see('PromQL query', { label: '"PromQL query" field appears' });
  const q = await t.page.$eval('#main textarea', (e) => e.value).catch(() => null);
  f.info('query kept when switching Logs -> Metrics', q);
  await t.click('Heartbeat', { within: '#main form .segmented', exact: true });
  await t.see(['Slug', 'Expected at least every'], { label: 'heartbeat fields appear' });
  await t.notSee('Threshold', { label: 'threshold goes away for heartbeat' });
  s = await summary(t.page);
  f.ui('heartbeat with no slug: asks for the slug', /Give the heartbeat a slug/.test(s), s.slice(0, 160));
  await t.type('nightly-backup', slug, { label: 'type the slug' });
  s = await summary(t.page);
  f.ui('heartbeat summary: silent for more than 1 hour', s.includes(`${slug} is silent for more than 1 hour`), s.slice(0, 160));
  await t.shot('heartbeat', { selector: '#main form' }, 'Editor on the Heartbeat type');
  await t.click('APM', { within: '#main form .segmented', exact: true });
  await t.see('Threshold (%)', { label: 'APM again: "Threshold (%)"' });
  const th = await t.page.$eval('#main input[inputmode=decimal]', (e) => e.value).catch(() => null);
  f.ui('threshold goes back to the APM default (5 %)', th === '5', th);
  await t.type('input[inputmode=decimal]', 'abc', { label: 'type "abc" in the threshold' });
  s = await summary(t.page);
  f.ui('non-numeric threshold: "The threshold must be a number."', s.includes('The threshold must be a number.'), s.slice(0, 160));
  f.ui('Create disabled', (await disabled(t.page, 'Create alert')) === true);
  const all = (await c.get('/api/alerts')).json || [];
  f.check('no rule created', !all.some((a) => a.name === rule || a.config?.heartbeat === slug));
  t.clean();
});
