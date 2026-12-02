// Infrastructure > Kubernetes, scenario 04: the "Filter by namespace or name" field
// filters pods and workloads by namespace and by name.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { sendCluster, waitCluster } from '../../_data.mjs';
import { CLUSTER } from '../../_k8s.mjs';

const cluster = name('cluster');
const card = '#main .table-wrap table';
const firstCol = (t) => t.page.$$eval(`${card} tbody tr td:first-child`, (xs) => xs.map((x) => x.innerText.trim())).catch(() => []);
await scenario(import.meta.url, {
  title: 'Infrastructure > Kubernetes: filter by namespace',
  objetivo: 'Someone who looks after one team filters by that team\'s namespace; the filter applies to pods and to workloads, and a filter with no results is explained.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the cluster (namespaces shop and jobs)', 'Open Infrastructure > Kubernetes on the cluster', 'Type `jobs`', 'Type `shop`', 'Switch to Workloads with `shop` in the filter', 'Type `jobs` in Workloads', 'Type `zzz-nada`'],
  entrada: '- pods: shop/api-7d9f-abcde, shop/api-7d9f-fghij, jobs/migrate-xyz\n- workloads: shop/api, shop/web',
  esperado: ['`jobs`: only migrate-xyz', '`shop`: the 2 api-7d9f pods', 'Workloads with `shop`: api and web (the filter stays)', 'Workloads with `jobs`: no rows', '`zzz-nada`: no rows, with a message'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendCluster(f, c, key, cluster, CLUSTER);
  await waitCluster(c, cluster, CLUSTER);
  const t = await f.desk(`/infrastructure/kubernetes?cluster=${cluster}&range=15m`);
  await t.see('migrate-xyz');
  await t.type('Filter by namespace', 'jobs');
  let r = await firstCol(t);
  f.ui('`jobs`: only migrate-xyz', r.join() === 'migrate-xyz', r.join(', '));
  await t.shot('filtro-jobs', { text: 'migrate-xyz', container: 'section' }, 'Filter jobs');
  await t.type('Filter by namespace', 'shop');
  r = await firstCol(t);
  f.ui('`shop`: the 2 pods of the namespace', r.length === 2 && r.every((x) => x.startsWith('api-7d9f')), r.join(', '));
  await t.type('Filter by namespace', 'fghij');
  r = await firstCol(t);
  f.ui('by pod name: 1 row', r.join() === 'api-7d9f-fghij', r.join(', '));
  await t.type('Filter by namespace', 'shop');
  await t.click('Workloads', { within: '#main .segmented', exact: true });
  const v = await t.page.$eval('input[placeholder^="Filter by namespace"]', (x) => x.value).catch(() => '');
  f.ui('filter stays when switching to Workloads', v === 'shop', v);
  r = await firstCol(t);
  f.ui('Workloads with `shop`: api and web', r.sort().join() === 'api,web', r.join(', '));
  await t.type('Filter by namespace', 'jobs');
  r = await firstCol(t);
  f.ui('Workloads with `jobs`: no rows', r.length === 0, r.join(', '));
  await t.click('Pods', { within: '#main .segmented', exact: true });
  await t.type('Filter by namespace', 'zzz-nada');
  r = await firstCol(t);
  f.ui('`zzz-nada`: no rows', r.length === 0, r.join(', '));
  const tx = await t.text();
  const explained = /no pods? match|nothing matches|no results|no pods/i.test(tx);
  f.uxc('filter with no results: message explaining the empty list', explained, explained ? '' : 'table shows only the header');
  if (!explained) f.bug({ sev: 'low', title: 'Kubernetes: filter with no results leaves pods/workloads with no message', detail: 'With a filter that matches nothing, the Pods (or Workloads) table shows only the header, with no "No pod matches the filter". Infrastructure.jsx (Kubernetes) does not handle `pods.length === 0` / `wl.length === 0`.' });
  await t.shot('filtro-vazio', { text: 'Restarts', container: 'section' }, 'Filter with no results');
  t.clean();
});
