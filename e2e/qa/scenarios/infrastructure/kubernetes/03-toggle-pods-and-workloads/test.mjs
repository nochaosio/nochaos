// Infrastructure > Kubernetes, scenario 03: the Pods / Workloads toggle switches the table;
// degraded workloads (available < desired) come first and in red.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { rowCells, sendCluster, waitCluster } from '../../_data.mjs';
import { CLUSTER } from '../../_k8s.mjs';

const cluster = name('cluster');
const card = '#main .table-wrap table';
await scenario(import.meta.url, {
  title: 'Infrastructure > Kubernetes: toggle between pods and workloads',
  objetivo: 'After looking at the pods, the user switches to Workloads and immediately finds the deployment that does not have all its replicas, like the Datadog "Deployments" or the Dynatrace workload view.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the cluster with deployments shop/api (3 desired, 2 available) and shop/web (2/2)', 'Open Infrastructure > Kubernetes on the cluster', 'Click "Workloads"', 'Read the rows, the order and the colors', 'Click "Pods"'],
  entrada: '- `qa-s-<RUN>-cluster` (same cluster as scenario 01)\n- deployments: shop/api desired 3 available 2; shop/web desired 2 available 2',
  esperado: ['Card title changes to "Workloads", columns Workload, Kind, Namespace, Available / desired', 'api: Deployment, shop, "2 / 3" with an error badge, in the 1st row', 'web: "2 / 2" with an ok badge', 'Back in "Pods": pods show again'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendCluster(f, c, key, cluster, CLUSTER);
  const k = await waitCluster(c, cluster, CLUSTER);
  const api = (k.workloads || []).find((w) => w.name === 'api');
  f.check('API: deployment api 3 desired / 2 available', api?.desired === 3 && api?.available === 2, JSON.stringify(api));
  const t = await f.desk(`/infrastructure/kubernetes?cluster=${cluster}&range=15m`);
  await t.see('api-7d9f-abcde');
  await t.click('Workloads', { within: '#main .segmented', exact: true });
  await t.see(['Available / desired', 'Deployment']);
  const title = await t.page.evaluate(() => [...document.querySelectorAll('#main section header.card-header')].map((x) => x.textContent).join(' | '));
  f.ui('card title becomes "Workloads"', /Workloads/.test(title) && /degraded first/.test(title), title.slice(0, 120));
  const h = await t.page.$$eval(`${card} thead th`, (xs) => xs.map((x) => x.textContent.trim()));
  f.ui('workload columns', h.join('|') === 'Workload|Kind|Namespace|Available / desired', h.join(' | '));
  const first = await t.page.$eval(`${card} tbody tr td`, (x) => x.innerText.trim()).catch(() => '');
  f.ui('api (degraded) in the 1st row', first === 'api', first);
  const a = await rowCells(t.page, 'api', card); const w = await rowCells(t.page, 'web', card);
  f.ui('api: Deployment, shop, 2 / 3', a?.join('|') === 'api|Deployment|shop|2 / 3', a?.join(' | '));
  f.ui('web: Deployment, shop, 2 / 2', w?.join('|') === 'web|Deployment|shop|2 / 2', w?.join(' | '));
  const badges = await t.page.evaluate((sel) => [...document.querySelectorAll(`${sel} tbody tr`)].map((r) => r.querySelector('.badge')?.className), card);
  f.ui('red badge on the degraded one and green on the complete one', badges[0]?.includes('error') && badges[1]?.includes('ok'), badges.join(', '));
  await t.notSee('api-7d9f-abcde', { label: 'pods disappear on the Workloads tab' });
  await t.shot('workloads', { text: 'Available / desired', container: 'section' }, 'Workloads: degraded api first');
  await t.click('Pods', { within: '#main .segmented', exact: true });
  await t.see(['api-7d9f-abcde', 'Restarts'], { label: 'back in Pods: pods and the Restarts column' });
  f.uxc('the chosen tab stays in the URL (shareable)', /tab=|view=/.test(t.page.url()), t.page.url().replace(/^https?:\/\/[^/]+/, ''));
  t.clean();
});
