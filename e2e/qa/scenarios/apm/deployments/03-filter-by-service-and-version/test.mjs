// APM > Deployments, scenario 03: the "Filter by service or version" field filters by service and by
// version; a filter with no results should talk about the filter.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitDeploy } from '../_data.mjs';

const web = name('web'); const a = name('cat'); const b = name('pay');
await scenario(import.meta.url, {
  title: 'APM > Deployments: filter by service and by version',
  objetivo: 'With many deploys, find the one of a service or a version by typing; and understand when the filter does not match.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment', 'Module deployments on for the account (off by default on community: the scenario reports BLOCKED)', 'Flink deployments job running'],
  passos: ['Send `cat` 1.4.0 -> 1.5.0 and `pay` 3.1.0 -> 3.2.0 (120 req on the old one, 60 on the new one)', 'Open APM > Deployments', 'Filter by the RUN', 'Filter by `3.2.0` and then by the cat name', 'Filter by `zzz-<RUN>`'],
  entrada: '- `qa-s-<RUN>-cat`: 120 x `GET /api/items` on 1.4.0 (9-7 min ago), 60 on 1.5.0 (now)\n- `qa-s-<RUN>-pay`: the same on 3.1.0 -> 3.2.0',
  esperado: ['RUN: 2 rows', '`3.2.0`: only pay (among the RUN deploys)', 'cat name: only `1.4.0 → 1.5.0`', 'no results: empty table with a filter message'],
}, async (f) => {
  const c = await f.signIn();
  // The module is off by default in the community edition (catalog maturity).
  if (c.me.modules?.deployments === false) { f.block('module deployments off for the account (modules.deployments=false)'); return; }
  const key = await f.key();
  for (const [svc, v1, v2] of [[a, '1.4.0', '1.5.0'], [b, '3.1.0', '3.2.0']]) {
    await traffic(f, c, key, { caller: web, callee: svc, version: v1, requests: requests(120, { op: '/api/items', durMs: 20, startAgoMs: 420000, spreadMs: 1000 }) }, `${svc} ${v1}`);
    await traffic(f, c, key, { caller: web, callee: svc, version: v2, requests: requests(60, { op: '/api/items', durMs: 20, startAgoMs: 60000, spreadMs: 800 }) }, `${svc} ${v2}`);
  }
  const da = await waitDeploy(c, a, '1.5.0'); const db = await waitDeploy(c, b, '3.2.0', { timeout: 120000 });
  f.check('API: deploys cat 1.5.0 and pay 3.2.0 detected', !!da.d && !!db.d, `${da.d?.previous_version} -> 1.5.0; ${db.d?.previous_version} -> 3.2.0`);
  const t = await f.desk('/deployments?range=1h');
  const run = web.replace(/-web$/, '');
  const rows = () => t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ')));
  await t.type('Filter by service or version', run);
  let r = await rows();
  f.ui('filter RUN: 2 rows (cat and pay)', r.length === 2 && r.some((x) => x.includes(a)) && r.some((x) => x.includes(b)), `${r.length}`);
  await t.type('Filter by service or version', '3.2.0');
  r = (await rows()).filter((x) => x.includes(run));
  f.ui('filter 3.2.0: only the RUN pay', r.length === 1 && r[0].includes(b) && r[0].includes('3.1.0 → 3.2.0'), r.join(' || '));
  await t.type('Filter by service or version', a);
  r = await rows();
  f.ui('filter by cat: 1 row 1.4.0 → 1.5.0', r.length === 1 && r[0].includes('1.4.0 → 1.5.0'), r.join(' || '));
  await t.shot('filtro-servico', { selector: '#main table' }, 'Filter by the cat service');
  f.uxc('text filter stays in the URL (shareable link)', /[?&]q=/.test(t.page.url()), decodeURIComponent(t.page.url()).replace(/^https?:\/\/[^/]+/, ''));
  await t.type('Filter by service or version', `zzz-${run}`);
  f.ui('no results: no rows', (await t.rows()) === 0);
  const tx = await t.text();
  const filterMsg = !/No deployments in this range/.test(tx) && /match|filter/i.test(tx);
  f.uxc('empty-by-filter explains it is the filter', filterMsg, filterMsg ? '' : 'shows "No deployments in this range" and the install text (service.version) even with deploys in the period');
  if (!filterMsg) f.bug({ sev: 'low', title: 'Deployments: a text filter with no results shows "No deployments in this range" with install instructions', detail: 'With deploys in the period, a filter that matches nothing shows the same empty state as an account without deploys (asking to configure service.version). Deployments.jsx uses a single Empty for rows.length === 0; Failure patterns already tells them apart ("Nothing matches these filters").' });
  await t.shot('filtro-vazio', { text: 'No deployments' }, 'Filter with no results');
  t.clean();
});
