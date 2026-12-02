// Logs > Log patterns, scenario 04: sorting (Most bytes, Newest first) and NEW/SURGE markers consistent with the API.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, waitPatterns } from '../../_data.mjs';

const svc = name('lpsort');
await scenario(import.meta.url, {
  title: 'Logs > Log patterns: sort and NEW/SURGE markers',
  objetivo: 'Changing the sort reorders the table the same way as the API, and the NEW/SURGE markers and the New/Surging KPIs match what the API says about these templates.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-lpsort`', 'Open Log patterns and search for the service', 'Choose "Most bytes" in Sort', 'Choose "Newest first"', 'Check NEW/SURGE of each row against `is_new`/`surging` from the API'],
  entrada: '- 3 templates: login 30 lines (~38 B each), payment 15 (~42 B), cache 5 (~29 B); cache is the most recent (sent last, 70 s ago)',
  esperado: ['Most bytes: same order as the API `sort=bytes`', 'Newest first: same order as the API `sort=new`', 'Markers equal to the API flags'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const w = await waitPatterns(c, svc, { until });
  f.check('API: 3 templates', w.ps.length === 3, `${w.ps.length}`);
  const order = async (sort) => ((await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&sort=${sort}`)).json?.patterns || []).map((p) => (/logged/.test(p.template) ? 'login' : /payment/.test(p.template) ? 'payment' : 'cache'));
  const screenOrder = () => t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => (/logged in/.test(x.innerText) ? 'login' : /payment/.test(x.innerText) ? 'payment' : 'cache')));
  const t = await f.desk('/log-patterns?range=15m');
  await t.type('Search templates or services', svc);
  await t.see('cache miss', { timeout: 30000 });
  for (const [label, id] of [['Most bytes', 'bytes'], ['Newest first', 'new']]) {
    await t.select('select[aria-label="Sort"]', label);
    await new Promise((r) => setTimeout(r, 1500));
    const api = await order(id); const scr = await screenOrder();
    f.ui(`${label}: screen in the same order as the API`, api.join(',') === scr.join(','), `screen ${scr.join(',')} / API ${api.join(',')}`);
    await t.see(label.toLowerCase(), { label: `card hint says "${label.toLowerCase()}"` });
  }
  await t.shot('ordenado', { selector: '#main table' }, 'Sorted by Newest first');
  const rows = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText));
  for (const p of w.ps) {
    const r = rows.find((x) => x.includes(p.template.split('<')[0].trim().slice(0, 8))) || '';
    f.ui(`markers of "${p.template.slice(0, 30)}" match the API (new=${!!p.is_new}, surge=${!!p.surging})`, /\bNEW\b/.test(r) === !!p.is_new && /\bSURGE\b/.test(r) === !!p.surging, r.replace(/\s+/g, ' ').slice(0, 120));
  }
  f.info('API flags', w.ps.map((p) => `${p.template.slice(0, 20)} new=${p.is_new} surge=${p.surging}`).join(' | '));
  t.clean();
});
