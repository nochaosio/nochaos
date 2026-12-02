// APM > Service map, scenario 01: picking a service in "Focus" (depth 1) crops the map to its
// neighborhood and the "Table" view lists the edge with the calls and errors sent.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { sleep } from '../../../lib/scenario.mjs';
import { waitEdge, nodeLabels, hasNode, edgeRow, clickSeg } from '../_data.mjs';

const web = name('web'); const api = name('api'); const zed = name('zed'); const zed2 = name('zz');
await scenario(import.meta.url, {
  title: 'APM > Service map: focus a service and see the dependencies as a table',
  objetivo: 'On a map with many services, the investigator picks the service in "Focus" and sees only its neighbors; the table view gives the exact edge numbers.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 30 `web -> api` requests (6 with errors, with a PostgreSQL span) and 10 unrelated `zed -> zz`', 'Open APM > Service map', 'Pick `<RUN>-api` in "Focus" and depth 1', 'Check the URL and the drawn nodes', 'Click "Table"', 'Check the `web -> api` row'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 30 x `GET /api/orders`, 6 with HTTP 500, 30 ms, current time (each with `SELECT orders` on postgresql)\n- `qa-s-<RUN>-zed` -> `qa-s-<RUN>-zz`, 10 x `GET /x` (outside the api neighborhood)',
  esperado: ['API: edge web -> api with 30 calls and 6 errors', 'URL with `service=qa-s-<RUN>-api&depth=1`', 'Focused map draws web and api, without zed', 'Table: row web -> api, 30 calls, 6 errors, 20%'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(30, { op: '/api/orders', errors: 6, durMs: 30, startAgoMs: 15000, spreadMs: 300 }) });
  await traffic(f, c, key, { caller: zed, callee: zed2, requests: requests(10, { op: '/x', durMs: 20, startAgoMs: 15000, spreadMs: 300 }) }, 'unrelated traffic');
  const w = await waitEdge(c, web, api, { calls: 30, errors: 6 });
  f.info('graph source', `${w.source || 'stream'}`);
  f.check('API: edge web -> api with 30 calls', w.e?.calls === 30, `${w.e?.calls} of 30`);
  f.check('API: 6 errors on the edge', w.e?.errors === 6, `${w.e?.errors} of 6`);
  await waitEdge(c, zed, zed2, { calls: 10, timeout: 60000 });
  const t = await f.desk('/service-map?range=15m');
  const all = await nodeLabels(t);
  f.ui('full map draws the unrelated service (zed)', hasNode(all, zed), `${all.length} nodes`);
  await t.select('#main select', api, { label: `choose ${api} in "Focus"` });
  f.ui('click depth 1', await clickSeg(t, '1')); await sleep(1500);
  t.expectUrl(new RegExp(`service=${api}.*depth=1|depth=1.*service=${api}`));
  let labels = [];
  for (let i = 0; i < 20; i++) { labels = await nodeLabels(t); if (hasNode(labels, web) && hasNode(labels, api) && !hasNode(labels, zed)) break; await sleep(1000); }
  f.ui('focused map draws web and api', hasNode(labels, web) && hasNode(labels, api), labels.join(', '));
  f.ui('focused map does not draw the unrelated service', !hasNode(labels, zed), labels.join(', '));
  f.ui('depth 1: only web, api and the database (3 nodes)', labels.length === 3, `${labels.length} nodes: ${labels.join(', ')}`);
  await t.shot('mapa-focado', { selector: '#main svg[aria-label="Service map"]' }, `Map focused on ${api}, depth 1`);
  await t.click('Table', { within: '#main .segmented' });
  t.expectUrl(/view=table/);
  const row = await edgeRow(t, web, api);
  f.ui('table has the web -> api row', !!row, row ? row.join(' | ') : 'row missing');
  f.ui('table: 30 calls', row?.[3] === '30', row?.[3]);
  f.ui('table: 6 errors', row?.[5] === '6', row?.[5]);
  f.ui('table: error rate 20%', /^20(\.0)?\s?%$/.test(row?.[6] || ''), row?.[6]);
  await t.shot('tabela-arestas', { selector: '#main table' }, 'Table view: web -> api with 30 calls and 6 errors');
  t.clean();
});
