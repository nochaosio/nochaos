// Infrastructure > Kubernetes, scenario 02: the cluster selector restricts nodes and pods
// to the chosen cluster and stores the choice in the URL.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { kpi, sendCluster, waitCluster } from '../../_data.mjs';

const prod = name('prod'); const stg = name('stg');
const A = { nodes: [['prod-node-1', true, 0.4], ['prod-node-2', true, 0.6]], pods: [['shop', 'checkout-1', 'prod-node-1', 2, 0.2, 0]] };
const B = { nodes: [['stg-node-1', true, 0.2]], pods: [['shop', 'checkout-stg-1', 'stg-node-1', 2, 0.1, 0], ['shop', 'checkout-stg-2', 'stg-node-1', 1, 0, 0]] };
await scenario(import.meta.url, {
  title: 'Infrastructure > Kubernetes: choose the cluster',
  objetivo: 'With several clusters (prod, staging), the user picks one in the selector and sees only its nodes and pods; the choice stays in the URL for sharing, and "All clusters" brings everything back together.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send cluster `prod` (2 nodes, 1 pod) and `stg` (1 node, 2 pods, 1 Pending)', 'Open Infrastructure > Kubernetes with no cluster', 'Choose `prod` in the selector', 'Choose `stg`', 'Choose "All clusters"'],
  entrada: '- `qa-s-<RUN>-prod`: prod-node-1, prod-node-2 (Ready); pod shop/checkout-1 Running\n- `qa-s-<RUN>-stg`: stg-node-1 (Ready); pods checkout-stg-1 Running, checkout-stg-2 Pending',
  esperado: ['Both clusters in the selector', 'prod: URL `cluster=qa-s-<RUN>-prod`, KPI Nodes ready 2 / 2, no stg-node-1', 'stg: KPI Nodes ready 1 / 1, Pods running 1, problems 1, no prod-node-1', '"All clusters": `cluster` leaves the URL and the nodes of both show'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendCluster(f, c, key, prod, A);
  await sendCluster(f, c, key, stg, B);
  await waitCluster(c, prod, A); await waitCluster(c, stg, B);
  const all = (await c.get('/api/infra/kubernetes?range=15m')).json || {};
  f.check('API: both clusters listed with no filter', [prod, stg].every((x) => (all.clusters || []).includes(x)), (all.clusters || []).join(', '));
  const t = await f.desk('/infrastructure/kubernetes?range=15m');
  const opts = await t.page.$$eval('select option', (xs) => xs.map((x) => x.value));
  f.ui('selector offers both clusters and "All clusters"', opts.includes('') && opts.includes(prod) && opts.includes(stg), `${opts.length} options`);
  const pick = async (v) => { await t.page.select('#main select, select.input', v).catch(() => null); await new Promise((r) => setTimeout(r, 2500)); };
  await pick(prod);
  t.expectUrl(new RegExp(`cluster=${prod}`), 'URL with cluster=prod');
  const keepsRange = t.expectUrl(/range=15m/, 'choosing the cluster keeps the range (15m) in the URL');
  if (!keepsRange) f.bug({ sev: 'medium', title: 'Kubernetes: choosing a cluster wipes range and env from the URL', detail: 'The selector calls setParams({ cluster }) and replaces all parameters: the chosen range (15m) goes back to the default 1h and the environment is lost. Infrastructure.jsx (Kubernetes), onChange of the <select>: it should copy the current params and change only cluster.' });
  const opts2 = await t.page.$$eval('select.input option', (xs) => xs.map((x) => x.value));
  const canSwitch = opts2.includes(stg);
  f.ui('with prod chosen, the selector still offers stg', canSwitch, opts2.join(', '));
  if (!canSwitch) f.bug({ sev: 'medium', title: 'Kubernetes: after choosing a cluster the selector lists only that cluster', detail: 'The selector list comes from `clusters` in the same response, which the API already filters by `cluster=` (telemetry_infra.go, the "clusters" query uses the same `k8s_cluster_name=<c>` selector). To switch from prod to stg you have to go back to "All clusters" first. The cluster list should ignore the cluster filter.' });
  await t.see(['prod-node-1', 'prod-node-2', 'checkout-1']);
  await t.notSee('stg-node-1', { label: 'stg node disappears with prod chosen' });
  f.ui('prod: Nodes ready 2 / 2', (await kpi(t.page, 'Nodes ready')) === '2 / 2', await kpi(t.page, 'Nodes ready'));
  await t.shot('cluster-prod', { text: 'prod-node-2', container: 'section' }, 'Only the nodes of the prod cluster');
  if (!canSwitch) await pick(''); // workaround: go through "All clusters"
  await pick(stg);
  t.expectUrl(new RegExp(`cluster=${stg}`), 'URL with cluster=stg');
  await t.see(['stg-node-1', 'checkout-stg-2', 'Pending']);
  await t.notSee('prod-node-1', { label: 'prod node disappears with stg chosen' });
  f.ui('stg: Nodes ready 1 / 1', (await kpi(t.page, 'Nodes ready')) === '1 / 1', await kpi(t.page, 'Nodes ready'));
  f.ui('stg: Pods running 1', (await kpi(t.page, 'Pods running')) === '1', await kpi(t.page, 'Pods running'));
  f.ui('stg: 1 pod with problems (Pending), 0 restarts', (await kpi(t.page, 'Pods with problems')) === '1 / 0', await kpi(t.page, 'Pods with problems'));
  await pick('');
  f.ui('"All clusters": cluster leaves the URL', !/cluster=/.test(t.page.url()), t.page.url().replace(/^https?:\/\/[^/]+/, ''));
  await t.see(['prod-node-1', 'stg-node-1'], { label: 'nodes of both clusters are back' });
  // Open the shared URL already filtered.
  await t.open(`/infrastructure/kubernetes?cluster=${stg}&range=15m`);
  const sel = await t.page.$eval('select.input', (x) => x.value).catch(() => '');
  f.ui('URL with cluster opens with the selector already on the cluster', sel === stg, sel);
  t.clean();
});
