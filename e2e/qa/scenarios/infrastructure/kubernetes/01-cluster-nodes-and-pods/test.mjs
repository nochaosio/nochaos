// Infrastructure > Kubernetes, scenario 01: KPIs, nodes and pods of the cluster with the values
// sent; restarts highlighted and pods with problems first.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { kpi, measureTable, near, rowCells, sendCluster, waitCluster } from '../../_data.mjs';
import { CLUSTER } from '../../_k8s.mjs';

const cluster = name('cluster');
await scenario(import.meta.url, {
  title: 'Infrastructure > Kubernetes: cluster nodes and pods',
  objetivo: 'Someone who opens the Kubernetes view sees how many nodes are ready, how many pods are running, which ones have problems and which ones restarted, with the exact numbers from the k8s_cluster receiver (like the Datadog Kubernetes Overview).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 2 nodes, 3 pods and 2 deployments', 'Check the API', 'Open Infrastructure > Kubernetes with `?cluster=<cluster>`', 'Read KPIs, the nodes table and the pods table', 'Check the restart highlight, the pod order and the column alignment'],
  entrada: '- `qa-s-<RUN>-cluster`: node-a Ready (CPU 0.5), node-b Not ready (CPU 1.5), memory 2e9 of 8e9\n- pods shop/api-7d9f-abcde (Running, 0.25 CPU, 256 MB, 3 restarts), shop/api-7d9f-fghij (Running, 0.15), jobs/migrate-xyz (Failed)\n- deployments shop/api 3/2, shop/web 2/2',
  esperado: ['KPIs: Nodes ready 1 / 2, Pods running 2, problems/restarts 1 / 3', 'node-a Ready 500m 25% 2 pods; node-b Not ready 1.50 cores 0 pods', 'migrate-xyz (Failed) in the 1st row, then api-7d9f-abcde', 'api-7d9f-abcde: 250m, 244 MB, 3 in red and bold', 'Headers aligned with the cells'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendCluster(f, c, key, cluster, CLUSTER);
  const k = await waitCluster(c, cluster, CLUSTER);
  const na = (k.nodes || []).find((n) => n.node === 'node-a'); const nb = (k.nodes || []).find((n) => n.node === 'node-b');
  f.check('API: node-a ready, node-b not ready', na?.ready === true && nb?.ready === false, `${na?.ready} / ${nb?.ready}`);
  f.check('API: summary 2 nodes, 1 ready, Running 2, Failed 1, 3 restarts', k.summary?.nodes === 2 && k.summary?.nodes_ready === 1 && k.summary?.pods_by_phase?.Running === 2 && k.summary?.pods_by_phase?.Failed === 1 && near(k.summary?.restarts, 3, 0.5), JSON.stringify(k.summary));
  const t = await f.desk(`/infrastructure/kubernetes?cluster=${cluster}&range=15m`);
  await t.see(['node-a', 'node-b', 'api-7d9f-abcde', 'migrate-xyz']);
  const kp = { ready: await kpi(t.page, 'Nodes ready'), run: await kpi(t.page, 'Pods running'), prob: await kpi(t.page, 'Pods with problems') };
  f.ui('KPI Nodes ready = 1 / 2', kp.ready === '1 / 2', kp.ready);
  f.ui('KPI Pods running = 2', kp.run === '2', kp.run);
  f.ui('KPI problems / restarts = 1 / 3', kp.prob === '1 / 3', kp.prob);
  const nA = await rowCells(t.page, 'node-a', '#main table'); const nB = await rowCells(t.page, 'node-b', '#main table');
  f.ui('node-a: Ready, 500m, memory 25%, 2 pods', nA?.[2] === 'Ready' && nA?.[3] === '500m' && nA?.[4] === '25%' && nA?.[5] === '2', nA?.join(' | '));
  f.ui('node-b: Not ready, 1.50 cores, 0 pods', nB?.[2] === 'Not ready' && nB?.[3] === '1.50 cores' && nB?.[5] === '0', nB?.join(' | '));
  const podSel = '#main .table-wrap table';
  const order = await t.page.$$eval(`${podSel} tbody tr td:first-child`, (xs) => xs.map((x) => x.innerText.trim()));
  f.ui('pods: Failed first, then the one that restarted', order[0] === 'migrate-xyz' && order[1] === 'api-7d9f-abcde', order.join(', '));
  const p1 = await rowCells(t.page, 'api-7d9f-abcde', podSel);
  f.ui('api-7d9f-abcde: shop, node-a, Running, 250m, 244 MB, 3 restarts', p1?.join('|') === 'api-7d9f-abcde|shop|node-a|Running|250m|244 MB|3', p1?.join(' | '));
  const st = await t.page.evaluate((sel) => {
    const r = [...document.querySelectorAll(`${sel} tbody tr`)];
    const s = (txt) => { const td = r.find((x) => x.innerText.includes(txt))?.lastElementChild; return td ? [getComputedStyle(td).color, getComputedStyle(td).fontWeight] : null; };
    return { hot: s('api-7d9f-abcde'), cold: s('api-7d9f-fghij') };
  }, podSel);
  f.ui('restarts > 0 highlighted (different color and bold)', st.hot && st.cold && st.hot[0] !== st.cold[0] && Number(st.hot[1]) >= 600, JSON.stringify(st));
  for (const [label, sel] of [['nodes', '#main section table'], ['pods', podSel]]) {
    const m = await measureTable(t.page, sel);
    const bad = (m || []).filter((x) => x.cellL > 3 || x.cellR > 3 || x.text > 3);
    f.ui(`${label} table: headers aligned with the cells`, m && bad.length === 0, bad.map((x) => `${x.h} ${x.text.toFixed(1)}px`).join(', ') || `${m?.length} columns`);
  }
  await t.shot('k8s-nos', { text: 'node-b', container: 'section' }, 'Nodes: node-a Ready, node-b Not ready');
  await t.shot('k8s-pods', { text: 'migrate-xyz', container: 'section' }, 'Pods with problems and restarts first');
  t.clean();
});
