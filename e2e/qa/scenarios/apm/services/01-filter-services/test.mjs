// APM > Services, scenario 01: the "Filter services" field filters the list while typing
// and explains when nothing matches.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../../lib/data.mjs';

const web = name('loja-web'); const api = name('loja-api'); const busca = name('loja-busca');
await scenario(import.meta.url, {
  title: 'APM > Services: filter services by name',
  objetivo: 'A user with many services finds theirs by typing part of the name; the list reacts to every key and a filter with no results says so.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 20 requests `loja-web -> loja-api` and 10 `loja-web -> loja-busca`', 'Open APM > Services', 'Type `<RUN>` in "Filter services"', 'Check that only the 2 called services (with SERVER spans) stay in the list', 'Complete it to `<RUN>-loja-api`', 'Replace it with `zzz-<RUN>`'],
  entrada: '- `qa-s-<RUN>-loja-web` -> `qa-s-<RUN>-loja-api`, 20 x `GET /api/produtos`, 30 ms, no errors\n- `qa-s-<RUN>-loja-web` -> `qa-s-<RUN>-loja-busca`, 10 x `GET /buscar`, 60 ms\n- loja-web only has CLIENT spans: under the product RED semantics (docs/red-semantics.md) it is not listed in Services',
  esperado: ['With `<RUN>`: exactly 2 rows (loja-api and loja-busca)', 'With `<RUN>-loja-api`: 1 row', 'With `zzz-<RUN>`: "No service matches the filter" and no rows'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(20, { op: '/api/produtos', durMs: 30, startAgoMs: 120000, spreadMs: 1000 }) });
  await traffic(f, c, key, { caller: web, callee: busca, requests: requests(10, { op: '/buscar', durMs: 60, startAgoMs: 110000, spreadMs: 1000 }) }, 'busca traffic');
  const w = await waitService(c, api, { calls: 20 });
  await waitService(c, busca, { calls: 10 });
  f.check('service loja-api in RED with 20 calls', w.done, `${w.n} calls`);
  const t = await f.desk('/services?range=15m');
  const run = web.replace(/-loja-web$/, '');
  await t.type('Filter services', run);
  await t.see([api, busca]);
  const n2 = await t.rows();
  f.ui('filter by RUN: 2 rows', n2 === 2, `${n2} rows`);
  await t.shot('filtro-run', { selector: '#main table' }, 'Filter by RUN: only the 2 services of the scenario');
  await t.type('Filter services', api);
  const n1 = await t.rows();
  f.ui('filter by full name: 1 row', n1 === 1, `${n1} rows`);
  await t.notSee(busca, { label: 'loja-busca disappears when filtering by loja-api' });
  await t.type('Filter services', `zzz-${run}`);
  await t.see('No service matches the filter');
  f.ui('filter with no results: no rows', (await t.rows()) === 0);
  await t.shot('filtro-vazio', { text: 'No service matches the filter' }, 'Filter with no results explains the empty list');
  t.clean();
});
