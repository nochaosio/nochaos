// APM > Service map, scenario 03: the edge with errors shows up marked; clicking it opens the panel with the
// error rate; the "Databases" button hides the database node.
import { scenario, sleep } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitEdge, nodeLabels, hasNode, edgeRow } from '../_data.mjs';

const web = name('web'); const api = name('api');
const red = (t, a, b) => t.page.evaluate((x, y) => {
  const tr = [...document.querySelectorAll('#main table tbody tr')].find((r) => { const td = r.querySelectorAll('td'); return td[0]?.innerText.trim() === x && td[1]?.innerText.trim() === y; });
  return tr ? tr.querySelectorAll('td')[6].getAttribute('style') || '' : null;
}, a, b);
await scenario(import.meta.url, {
  title: 'APM > Service map: error edge marked and databases filter',
  objetivo: 'Whoever looks at the map must see where the error is: the failing edge has the error color, its panel gives the exact rate, and hiding the databases declutters the map.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 20 `web -> api` requests, 10 with HTTP 500 (with a PostgreSQL span)', 'Open the map focused on the api, depth 1, Table view', 'Check the color of the error rate of the web -> api row', 'Click the row and check the edge panel', 'Go back to Map and click "Databases"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 20 x `POST /api/pay`, 10 with HTTP 500 (50 %), 40 ms, current time\n- each request has `SELECT orders` (db.system.name=postgresql) under the api',
  esperado: ['Table: 10 errors, 50%, cell in the error color', 'Edge panel: Error rate 50%, latency and error charts, Traces shortcut', 'Map with databases: 3 nodes; without databases: 2 nodes (web and api)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(20, { op: '/api/pay', method: 'POST', errors: 10, durMs: 40, startAgoMs: 15000, spreadMs: 300 }) });
  const w = await waitEdge(c, web, api, { calls: 20, errors: 10 });
  f.check('API: edge web -> api with 20 calls and 10 errors', w.e?.calls === 20 && w.e?.errors === 10, `${w.e?.calls} calls, ${w.e?.errors} errors`);
  const t = await f.desk(`/service-map?range=15m&service=${encodeURIComponent(api)}&depth=1&view=table`);
  const row = await edgeRow(t, web, api);
  f.ui('table: web -> api with 10 errors and 50%', row?.[5] === '10' && /^50(\.0)?\s?%$/.test(row?.[6] || ''), row ? row.join(' | ') : 'row missing');
  const st = await red(t, web, api);
  f.ui('edge error rate in the error color', /var\(--error\)/.test(st || ''), st || 'no color');
  await t.clickRow(web, { label: 'click the web -> api row' });
  await t.see(['Throughput', 'Error rate', '50%', 'Latency p95: client vs server', 'Errors'], { label: 'edge panel with 50% rate and charts', timeout: 30000 });
  await t.shot('painel-aresta', { selector: '#main aside' }, 'Edge panel web -> api with 50% errors');
  await t.click('Map', { within: '#main .segmented' });
  let a = [];
  for (let i = 0; i < 15; i++) { a = await nodeLabels(t); if (a.length >= 3) break; await sleep(1000); }
  f.ui('Map with databases: web, api and the database (3 nodes)', a.length === 3 && hasNode(a, web) && hasNode(a, api), a.join(', '));
  await t.click('Databases', { within: '#main' });
  let b = [];
  for (let i = 0; i < 10; i++) { b = await nodeLabels(t); if (b.length === 2) break; await sleep(800); }
  f.ui('"Databases" off: only web and api', b.length === 2 && hasNode(b, web) && hasNode(b, api), b.join(', '));
  await t.shot('mapa-sem-bancos', { selector: '#main svg[aria-label="Service map"]' }, 'Map without the database node');
  t.clean();
});
