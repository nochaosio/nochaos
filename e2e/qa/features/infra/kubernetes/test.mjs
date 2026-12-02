// Infrastructure > Kubernetes: nodes, pods, phases, restarts and workloads in the k8s_cluster receiver format.
import { CFG, ingest, otlpMetrics, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const cluster = `qa-cluster-${CFG.runId}`;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const SPEC = {
  title: 'Infrastructure > Kubernetes',
  objetivo: 'Verify that a cluster sent in the k8s_cluster/kubeletstats receiver format shows with nodes (ready/not ready), pods by phase, CPU/memory, restarts and the deployment with exact desired/available.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send metrics for 2 nodes, 3 pods, containers and 1 deployment', 'Query `GET /api/infra/kubernetes?range=15m&cluster=<cluster>`', 'Open `/infrastructure/kubernetes?cluster=<cluster>`; empty state'],
  entrada: `- \`k8s.cluster.name=qa-cluster-<RUN>\`
- node-a ready (1), cpu 0.5, working set 2e9, available 6e9; node-b not ready (0), cpu 1.5
- pods: shop/api-7d9f-abcde (Running, node-a, cpu 0.25, 256 MB, 3 restarts), shop/api-7d9f-fghij (Running, node-a), jobs/migrate-xyz (Failed, node-b)
- deployment shop/api desired 3, available 2`,
  esperado: ['cluster listed', 'node-a ready, node-b not ready', 'pods Running 2, Failed 1; pods per node 2/0', 'restarts 3', 'deployment 3/2', 'screen shows node-a and api-7d9f-abcde'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const pts = (v) => [0, 30000, 60000, 90000].map((agoMs) => ({ agoMs: agoMs + 1000, value: v }));
  const res = (o) => ({ 'k8s.cluster.name': cluster, ...o });
  const bodies = [];
  for (const [i, n] of ['node-a', 'node-b'].entries()) bodies.push(otlpMetrics(res({ 'k8s.node.name': n }), [
    { name: 'k8s.node.condition_ready', unit: '1', type: 'gauge', int: true, points: pts(i === 0 ? 1 : 0) },
    { name: 'k8s.node.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(0.5 + i) },
    { name: 'k8s.node.memory.working_set', unit: 'By', type: 'gauge', points: pts(2e9) },
    { name: 'k8s.node.memory.available', unit: 'By', type: 'gauge', points: pts(6e9) }]));
  for (const [ns, pod, node, phase, cpu, restarts] of [['shop', 'api-7d9f-abcde', 'node-a', 2, 0.25, 3], ['shop', 'api-7d9f-fghij', 'node-a', 2, 0.15, 0], ['jobs', 'migrate-xyz', 'node-b', 4, 0, 0]]) {
    bodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.node.name': node }), [
      { name: 'k8s.pod.phase', unit: '', type: 'gauge', int: true, points: pts(phase) },
      { name: 'k8s.pod.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(cpu) },
      { name: 'k8s.pod.memory.working_set', unit: 'By', type: 'gauge', points: pts(256e6) }]));
    bodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.container.name': 'app' }), [
      { name: 'k8s.container.restarts', unit: '{restart}', type: 'gauge', int: true, points: [{ agoMs: 120000, value: 0 }, { agoMs: 45000, value: restarts }] }]));
  }
  bodies.push(otlpMetrics(res({ 'k8s.namespace.name': 'shop', 'k8s.deployment.name': 'api' }), [
    { name: 'k8s.deployment.desired', unit: '{pod}', type: 'gauge', int: true, points: pts(3) },
    { name: 'k8s.deployment.available', unit: '{pod}', type: 'gauge', int: true, points: pts(2) }]));
  const st = []; for (const b of bodies) st.push((await ingest(c, key, 'metrics', b)).status);
  f.check('k8s metrics accepted', st.every((x) => x === 200), st.join(','));
  const kl = await until(async () => { const r = await c.get(`/api/infra/kubernetes?range=15m&cluster=${encodeURIComponent(cluster)}`); const j = r.json || {}; const p = (j.pods || []).find((x) => x.pod === 'api-7d9f-abcde'); return { done: (j.pods || []).length >= 3 && (j.nodes || []).length >= 2 && p?.restarts >= 3, j }; }, { timeout: 180000 });
  const k = kl.j || {};
  const na = (k.nodes || []).find((n) => n.node === 'node-a'); const nb = (k.nodes || []).find((n) => n.node === 'node-b');
  f.check('cluster listed', JSON.stringify(k.clusters || []).includes(cluster));
  f.check('node-a ready, node-b not ready', na?.ready === true && nb?.ready === false, `${na?.ready} / ${nb?.ready}`);
  f.check('node CPU 0.5 / 1.5', near(na?.cpu, 0.5) && near(nb?.cpu, 1.5), `${na?.cpu} / ${nb?.cpu}`);
  f.check('node-a memory 2e9 / 8e9', near(na?.mem_used, 2e9, 1) && near(na?.mem_total, 8e9, 1), `${na?.mem_used} / ${na?.mem_total}`);
  f.check('Running pods per node 2 / 0', na?.pods === 2 && nb?.pods === 0, `${na?.pods} / ${nb?.pods}`);
  f.check('summary: 2 nodes, 1 ready, Running 2, Failed 1', k.summary?.nodes === 2 && k.summary?.nodes_ready === 1 && k.summary?.pods_by_phase?.Running === 2 && k.summary?.pods_by_phase?.Failed === 1, JSON.stringify(k.summary));
  const p1 = (k.pods || []).find((p) => p.pod === 'api-7d9f-abcde');
  f.check('pod: CPU 0.25, memory 256 MB, 3 restarts', near(p1?.cpu, 0.25) && near(p1?.memory, 256e6, 1) && near(p1?.restarts, 3, 0.5), `${p1?.cpu} / ${p1?.memory} / ${p1?.restarts}`);
  const dep = (k.workloads || []).find((w) => w.name === 'api');
  f.check('deployment api 3 desired / 2 available', dep?.desired === 3 && dep?.available === 2, JSON.stringify(dep));
  await f.screen(`/infrastructure/kubernetes?cluster=${encodeURIComponent(cluster)}&range=15m`, { label: 'Kubernetes', expect: ['node-a', 'api-7d9f-abcde'],
    crops: [{ name: 'k8s-nodes', text: 'node-b', container: 'table', caption: 'Nodes: node-a ready, node-b not ready' }, { name: 'k8s-pods', text: 'migrate-xyz', container: 'table', caption: 'Pods with phase, CPU, memory and restarts' }] });
  await f.emptyState('/infrastructure/kubernetes?range=15m&env=qa-vazio', { label: 'Kubernetes with no data', want: /No Kubernetes cluster reporting/i, crop: { name: 'k8s-empty', text: 'No Kubernetes cluster', caption: 'Empty state' } });
});
