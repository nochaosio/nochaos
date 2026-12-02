import { CFG, Suite, apiKey, ingest, otlpMetrics, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

await new Suite('infra').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const host = `e2e-host-${CFG.runId}`;
  const cluster = `e2e-cluster-${CFG.runId}`;
  const pts = (v, a = {}) => [0, 30000, 60000, 90000].map((agoMs) => ({ agoMs: agoMs + 1000, value: typeof v === 'function' ? v(agoMs) : v, attrs: a }));
  // Network counter grows 1000 B/s received, 500 B/s sent.
  const counter = (rate, a) => [120000, 90000, 60000, 30000, 0].map((agoMs) => ({ agoMs: agoMs + 1000, value: (200000 - agoMs) / 1000 * rate, attrs: a }));
  const hostMetrics = [
    { name: 'system.cpu.utilization', unit: '1', type: 'gauge', points: [...pts(0.75, { state: 'idle', cpu: 'cpu0' }), ...pts(0.2, { state: 'user', cpu: 'cpu0' }), ...pts(0.05, { state: 'system', cpu: 'cpu0' })] },
    { name: 'system.memory.utilization', unit: '1', type: 'gauge', points: [...pts(0.6, { state: 'used' }), ...pts(0.4, { state: 'free' })] },
    { name: 'system.memory.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(6e9, { state: 'used' }), ...pts(4e9, { state: 'free' })] },
    { name: 'system.filesystem.utilization', unit: '1', type: 'gauge', points: [...pts(0.42, { mountpoint: '/', type: 'ext4', device: '/dev/sda1' }), ...pts(0.9, { mountpoint: '/data', type: 'xfs', device: '/dev/sdb1' })] },
    { name: 'system.filesystem.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(42e9, { mountpoint: '/', type: 'ext4', device: '/dev/sda1', state: 'used' }), ...pts(58e9, { mountpoint: '/', type: 'ext4', device: '/dev/sda1', state: 'free' })] },
    { name: 'system.cpu.load_average.1m', unit: '{thread}', type: 'gauge', points: pts(1.5) },
    { name: 'system.cpu.load_average.5m', unit: '{thread}', type: 'gauge', points: pts(1.2) },
    { name: 'system.cpu.load_average.15m', unit: '{thread}', type: 'gauge', points: pts(0.9) },
    { name: 'system.cpu.logical.count', unit: '{cpu}', type: 'sum', monotonic: false, int: true, points: pts(4) },
    { name: 'system.network.io', unit: 'By', type: 'sum', points: [...counter(1000, { direction: 'receive', device: 'eth0' }), ...counter(500, { direction: 'transmit', device: 'eth0' })] },
  ];
  const r1 = await ingest(c, key, 'metrics', otlpMetrics({ 'host.name': host, 'os.type': 'linux', 'service.name': 'otelcol' }, hostMetrics));
  s.check('host metrics accepted', r1.status === 200, `HTTP ${r1.status} ${r1.text.slice(0, 100)}`);

  const res = (o) => ({ 'k8s.cluster.name': cluster, ...o });
  const nodes = ['node-a', 'node-b'];
  const k8sBodies = [];
  for (const [i, n] of nodes.entries()) {
    k8sBodies.push(otlpMetrics(res({ 'k8s.node.name': n }), [
      // unit "1" like the real k8s_cluster receiver (stored as k8s_node_condition_ready_ratio)
      { name: 'k8s.node.condition_ready', unit: '1', type: 'gauge', int: true, points: pts(i === 0 ? 1 : 0) },
      { name: 'k8s.node.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(0.5 + i) },
      { name: 'k8s.node.memory.working_set', unit: 'By', type: 'gauge', points: pts(2e9) },
      { name: 'k8s.node.memory.available', unit: 'By', type: 'gauge', points: pts(6e9) },
    ]));
  }
  const pods = [['shop', 'api-7d9f-abcde', 'node-a', 2, 0.25, 3], ['shop', 'api-7d9f-fghij', 'node-a', 2, 0.15, 0], ['jobs', 'migrate-xyz', 'node-b', 4, 0, 0]];
  for (const [ns, pod, node, phase, cpu, restarts] of pods) {
    k8sBodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.node.name': node }), [
      { name: 'k8s.pod.phase', unit: '', type: 'gauge', int: true, points: pts(phase) },
      { name: 'k8s.pod.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(cpu) },
      { name: 'k8s.pod.memory.working_set', unit: 'By', type: 'gauge', points: pts(256e6) },
    ]));
    k8sBodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.container.name': 'app' }), [
      // restarts go from 0 to `restarts` in the last 2 minutes (instant queries
      // do not see the newest ~30 s, so the last point is 45 s old)
      { name: 'k8s.container.restarts', unit: '{restart}', type: 'gauge', int: true, points: [{ agoMs: 120000, value: 0 }, { agoMs: 45000, value: restarts }] },
    ]));
  }
  k8sBodies.push(otlpMetrics(res({ 'k8s.namespace.name': 'shop', 'k8s.deployment.name': 'api' }), [
    { name: 'k8s.deployment.desired', unit: '{pod}', type: 'gauge', int: true, points: pts(3) },
    { name: 'k8s.deployment.available', unit: '{pod}', type: 'gauge', int: true, points: pts(2) },
  ]));
  const st = [];
  for (const b of k8sBodies) st.push((await ingest(c, key, 'metrics', b)).status);
  s.check('kubernetes metrics accepted', st.every((x) => x === 200), st.join(','));

  // --- hosts -------------------------------------------------------------------------------
  const hl = await until(async () => {
    const r = await c.get('/api/infra/hosts?range=15m');
    const h = (r.json?.hosts || r.json || []).find?.((x) => x.host === host);
    return { done: h && h.cpu > 0 && h.net_rx > 0, h, r };
  });
  const h = hl.h || {};
  s.check('hosts: host listed and up', h.host === host && h.up === true, JSON.stringify(h).slice(0, 200));
  s.check('hosts: cpu = 1 - idle = 0.25', near(h.cpu, 0.25), h.cpu);
  s.check('hosts: memory 0.6', near(h.memory, 0.6), h.memory);
  s.check('hosts: memory total 10 GB', near(h.mem_total, 10e9, 1), h.mem_total);
  s.check('hosts: worst disk 0.9', near(h.disk, 0.9), h.disk);
  s.check('hosts: load1 1.5, 4 cpus', near(h.load1, 1.5) && h.cpus === 4, `${h.load1} / ${h.cpus}`);
  s.check('hosts: network 1000 B/s in, 500 B/s out', near(h.net_rx, 1000, 50) && near(h.net_tx, 500, 25), `${h.net_rx} / ${h.net_tx}`);
  s.check('hosts: os linux', h.os === 'linux', h.os);
  const hd = await c.get(`/api/infra/hosts/${encodeURIComponent(host)}?range=15m`);
  const hj = hd.json || {};
  s.check('host detail answers', hd.status === 200, `HTTP ${hd.status} ${hd.text.slice(0, 100)}`);
  const fs = hj.filesystems || hj.fs || [];
  s.check('host detail: both filesystems', fs.length === 2 && fs.some((f) => f.mountpoint === '/data' && near(f.utilization, 0.9)), JSON.stringify(fs).slice(0, 200));
  s.check('host detail: root filesystem size 100 GB', fs.some((f) => f.mountpoint === '/' && near(f.size, 100e9, 1)), JSON.stringify(fs.find((f) => f.mountpoint === '/')));
  s.check('host detail: cpu, memory, load, network series', ['cpu', 'mem', 'load', 'net'].every((k) => JSON.stringify(hj).includes(`"${k}`)), Object.keys(hj).join(','));
  const unk = await c.get('/api/infra/hosts/does-not-exist-host?range=15m');
  s.check('unknown host: no series', unk.status === 404 || (unk.status === 200 && ['cpu', 'memory', 'network', 'filesystems'].every((x) => (unk.json?.[x] || []).length === 0)), `HTTP ${unk.status}`);
  const inj = await c.get(`/api/infra/hosts/${encodeURIComponent('x"}) or vector(1')}?range=15m`);
  s.check('host name with PromQL injection refused', inj.status === 400, `HTTP ${inj.status}`);

  // --- kubernetes ---------------------------------------------------------------------------
  const kl = await until(async () => {
    const r = await c.get(`/api/infra/kubernetes?range=15m&cluster=${encodeURIComponent(cluster)}`);
    const j = r.json || {};
    const p = (j.pods || []).find((x) => x.pod === 'api-7d9f-abcde');
    return { done: (j.pods || []).length >= 3 && (j.nodes || []).length >= 2 && p?.restarts >= 3, j, r };
  });
  const k = kl.j || {};
  s.check('kubernetes: cluster listed', JSON.stringify(k.clusters || []).includes(cluster), JSON.stringify(k.clusters).slice(0, 150));
  const na = (k.nodes || []).find((n) => n.node === 'node-a');
  const nb = (k.nodes || []).find((n) => n.node === 'node-b');
  s.check('kubernetes: node-a ready, node-b not ready', na?.ready === true && nb?.ready === false, `${na?.ready} / ${nb?.ready}`);
  s.check('kubernetes: node cpu cores', near(na?.cpu, 0.5) && near(nb?.cpu, 1.5), `${na?.cpu} / ${nb?.cpu}`);
  s.check('kubernetes: node memory used/total', near(na?.mem_used, 2e9, 1) && near(na?.mem_total, 8e9, 1), `${na?.mem_used} / ${na?.mem_total}`);
  // Only Running pods count on a node (the Failed one on node-b does not).
  s.check('kubernetes: running pods per node', na?.pods === 2 && nb?.pods === 0, `${na?.pods} / ${nb?.pods}`);
  s.check('kubernetes: summary', k.summary?.nodes === 2 && k.summary?.nodes_ready === 1 && k.summary?.pods_by_phase?.Running === 2 && k.summary?.pods_by_phase?.Failed === 1, JSON.stringify(k.summary));
  const p1 = (k.pods || []).find((p) => p.pod === 'api-7d9f-abcde');
  const p3 = (k.pods || []).find((p) => p.pod === 'migrate-xyz');
  s.check('kubernetes: pod phases', p1?.phase === 'Running' && p3?.phase === 'Failed', `${p1?.phase} / ${p3?.phase}`);
  s.check('kubernetes: pod cpu and memory', near(p1?.cpu, 0.25) && near(p1?.memory, 256e6, 1), `${p1?.cpu} / ${p1?.memory}`);
  s.check('kubernetes: restarts in the range', near(p1?.restarts, 3, 0.5) && near(k.summary?.restarts, 3, 0.5), `${p1?.restarts} / total ${k.summary?.restarts}`);
  const dep = (k.workloads || []).find((w) => w.name === 'api' && w.kind?.toLowerCase().startsWith('deploy'));
  s.check('kubernetes: deployment desired 3 / available 2', dep && dep.desired === 3 && dep.available === 2, JSON.stringify(dep));

  const { visit } = await browser(s, c);
  await visit('/infrastructure/hosts', { expect: [host] });
  await visit(`/infrastructure/hosts/${encodeURIComponent(host)}`, { expect: [host, '/data'] });
  await visit(`/infrastructure/kubernetes?cluster=${encodeURIComponent(cluster)}`, { expect: ['node-a', 'api-7d9f-abcde'] });
});
