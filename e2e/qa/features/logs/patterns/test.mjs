// Logs > Log patterns: Drain templates per service (Flink job).
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { sendLogs } from '../_data.mjs';

const svc = `qa-lp-${CFG.runId}`;
const SPEC = {
  title: 'Logs > Log patterns',
  objetivo: 'Verify that the 50 lines become 3 templates with counts, severities and masking of the variable parts, with filters and detail.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`', 'Log patterns Flink job running'],
  passos: ['Send the same 50 lines as Logs > Log explorer with `service.name=qa-lp-<RUN>`', 'Query `GET /api/logs/patterns?range=15m&service=<svc>` until the counts add up to 50 (up to 4 min)', 'Filters by severity and text; detail of the payment template; invalid range', 'Open `/log-patterns`, type the service into "Search templates or services", open the detail; empty state'],
  entrada: '- 30 x `user <n> logged in from <ip>` (INFO), 15 x `payment <n> failed: timeout after <n> ms` (ERROR), 5 x `cache miss for key product:<n>` (WARN)',
  esperado: ['3 templates with 30/15/5', 'IP and numbers masked in the template and in the example', 'shares add up to 1', 'filter severity=error returns only the payment one; q=cache only the cache one', 'range=2y rejected with 400', 'screen lists the 3 templates'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const pt = await until(async () => {
    const r = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&limit=50`);
    const ps = r.json?.patterns || [];
    return { done: ps.reduce((n, p) => n + p.count, 0) >= 50, ps, j: r.json };
  }, { timeout: 300000, every: 5000 });
  const ps = pt.ps || [];
  const login = ps.find((p) => /logged in/.test(p.template)); const pay = ps.find((p) => /payment/.test(p.template)); const miss = ps.find((p) => /cache miss/.test(p.template));
  f.check('3 templates', ps.length === 3, ps.map((p) => `${p.count}x ${p.template}`).join(' | '));
  f.check('counts 30 / 15 / 5', login?.count === 30 && pay?.count === 15 && miss?.count === 5, `${login?.count} / ${pay?.count} / ${miss?.count}`);
  f.check('severities info / error / warn', /info/i.test(login?.severity) && /error/i.test(pay?.severity) && /warn/i.test(miss?.severity), `${login?.severity} ${pay?.severity} ${miss?.severity}`);
  f.check('template masks numbers and IP', login && !/\d{4}/.test(login.template) && !/10\.1\./.test(login.template), login?.template);
  f.check('example masks the IP', login && !/10\.1\.\d+\.\d+/.test(login.example || ''), login?.example);
  f.check('shares add up to 1', Math.abs(ps.reduce((n, p) => n + p.share, 0) - 1) < 0.01);
  const e = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&severity=error`);
  f.check('filter severity=error', (e.json?.patterns || []).length === 1 && e.json.patterns[0].id === pay?.id, `${e.json?.patterns?.length}`);
  const q = await c.get(`/api/logs/patterns?range=15m&service=${encodeURIComponent(svc)}&q=cache`);
  f.check('text filter q=cache', (q.json?.patterns || []).length === 1 && q.json.patterns[0].id === miss?.id, `${q.json?.patterns?.length}`);
  f.check('invalid range (2y) rejected with 400', (await c.get('/api/logs/patterns?range=2y')).status === 400);
  const search = async (page) => { const el = await page.$('input[placeholder="Search templates or services"]'); if (el) { await el.type(svc); await new Promise((r) => setTimeout(r, 2500)); } };
  // The page does not accept ?service= in the URL: the filter is typed into the search box, as a person would.
  await f.screen(`/log-patterns?range=15m`, { label: 'Log patterns', expect: ['logged in', 'cache miss'], before: search, dataTimeout: 40000,
    crops: [{ name: 'log-patterns-table', selector: '#main table', caption: 'The 3 service templates with counts' }, { name: 'log-patterns-kpis', text: 'Surging patterns', container: '.kpis, .grid', caption: 'Log patterns KPIs' }] });
  if (pay) await f.screen(`/log-patterns/${pay.id}?range=15m`, { label: 'Log pattern detail', expect: ['payment', 'Template'],
    crops: [{ name: 'log-pattern-template', text: 'Template', caption: 'Template of the payment pattern' }, { name: 'log-pattern-example', text: 'Example', caption: 'Masked example' }] });
  await f.emptyState('/log-patterns?range=15m&env=qa-vazio', { label: 'Log patterns with no data', want: /No log patterns|No pattern matches/i, crop: { name: 'log-patterns-empty', text: 'No log patterns', caption: 'Empty state' } });
});
