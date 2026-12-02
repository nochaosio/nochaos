// APM > Errors, scenario 02: opening a group shows type, message, total, stack trace and sample
// traces; "Open" leads to the trace that failed.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, until } from '../../../lib/data.mjs';
import { waitGroups, kpis } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Errors: open a group and see the stack trace',
  objetivo: 'Whoever investigates an error opens the group and needs the stack trace, how many times it happened and a real trace to follow.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `web -> api`: 4 x `GET /api/stock` with `DbTimeout: pool exhausted` and 6 without errors', 'Open APM > Errors, filter by the api', 'Click the DbTimeout row', 'Check URL, title, message, Total occurrences 4, Stack trace with `app.js:42`', 'Click "Open" on a sample trace'],
  entrada: '- `qa-s-<RUN>-api`, 4 x `GET /api/stock` with exception `DbTimeout: pool exhausted`, stack `at handler (<api>/app.js:42:7)`\n- 6 x `GET /api/stock` without errors',
  esperado: ['URL `/errors/<fingerprint>`', 'Title DbTimeout, line under the title `pool exhausted`', 'Total occurrences 4; Service / operation with the api and `GET /api/stock`', 'Stack trace with `app.js:42:7` and `router.js:10:3`', '"Open" leads to `/traces/<id>` of one of the 4 traces with errors'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const b = await traffic(f, c, key, { caller: web, callee: api, requests: [
    ...requests(4, { op: '/api/stock', errors: 4, errorType: 'DbTimeout', errorMessage: 'pool exhausted', startAgoMs: 120000, spreadMs: 2000 }),
    ...requests(6, { op: '/api/stock', startAgoMs: 100000, spreadMs: 2000 }),
  ] });
  const g = await waitGroups(c, api, { DbTimeout: 4 });
  const fp = g.by.DbTimeout?.fingerprint;
  f.check('API: DbTimeout group with 4', g.by.DbTimeout?.in_range === 4, `${g.by.DbTimeout?.in_range}`);
  const t = await f.desk('/errors?range=1h');
  await t.type('Filter by service', api);
  await t.clickRow('DbTimeout');
  t.expectUrl(new RegExp(`/errors/${fp}`));
  await t.see(['DbTimeout', 'Stack trace', 'Sample traces'], { label: 'detail with title, stack trace and sample traces' });
  const meta = await t.page.$eval('#main .page-meta', (x) => x.innerText.trim()).catch(() => '');
  f.ui('line under the title: "pool exhausted"', meta === 'pool exhausted', meta);
  const k = await kpis(t);
  f.ui('Total occurrences 4', k['Total occurrences'] === '4', JSON.stringify(k));
  f.ui('Service / operation: api GET /api/stock', (k['Service / operation'] || '').includes(api) && (k['Service / operation'] || '').includes('GET /api/stock'), k['Service / operation']);
  await t.see([`${api}/app.js:42:7`, `${api}/router.js:10:3`], { label: 'stack trace with app.js:42:7 and router.js:10:3' });
  await t.shot('stack', { text: 'Stack trace' }, 'Stack trace of the DbTimeout group');
  const sample = await t.page.$$eval('#main a[href^="/traces/"]', (xs) => xs.map((a) => a.getAttribute('href').split('/traces/')[1]));
  const errIds = b.traceIds.slice(0, 4);
  f.ui('sample traces are from the 4 with errors', sample.length > 0 && sample.every((s) => errIds.includes(s)), `${[...new Set(sample)].length} samples`);
  if (sample[0]) {
    const t0 = Date.now(); const first = await c.get(`/api/traces/${sample[0]}`);
    if (first.status !== 200) await until(async () => ({ done: (await c.get(`/api/traces/${sample[0]}`)).status === 200 }), { timeout: 120000, every: 3000 });
    f.uxc('sample trace opens right away (issue #66)', first.status === 200, first.status === 200 ? '' : `HTTP ${first.status}; opened after ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  await t.click('Open', { within: '#main table', exact: true });
  t.expectUrl(/\/traces\/[0-9a-f]{32}/);
  await t.see(['Waterfall', api, 'GET /api/stock'], { label: 'sample trace opens with the api waterfall', timeout: 30000 });
  t.clean();
});
