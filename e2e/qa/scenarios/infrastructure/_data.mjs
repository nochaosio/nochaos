// Known Infrastructure data: hosts in the hostmetrics receiver format and
// a cluster in the k8s_cluster/kubeletstats receivers format (like
// qa/features/infra/*), with values chosen per scenario.
import { ingest, otlpMetrics, until } from '../../../lib/oop.mjs';

export const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

/**
 * Metrics of a host. o: { cpu, mem, disk, os, load1, cpus, rx, tx, ago } (ago: age of the newest point, ms).
 * Total memory always 10 GB; filesystems / (disk) and /data (0.3), 100 GB each.
 */
export function hostBody(host, o = {}) {
  const { cpu = 0.25, mem = 0.6, disk = 0.42, os = 'linux', load1 = 1.5, cpus = 4, rx = 1000, tx = 500, ago = 1000 } = o;
  const pts = (v, a = {}) => [0, 30000, 60000, 90000].map((x) => ({ agoMs: ago + x, value: v, attrs: a }));
  const counter = (rate, a) => [120000, 90000, 60000, 30000, 0].map((x) => ({ agoMs: ago + x, value: (200000 - x) / 1000 * rate, attrs: a }));
  const fsA = { mountpoint: '/', type: 'ext4', device: '/dev/sda1' }; const fsB = { mountpoint: '/data', type: 'xfs', device: '/dev/sdb1' };
  return otlpMetrics({ 'host.name': host, 'os.type': os, 'service.name': 'otelcol' }, [
    { name: 'system.cpu.utilization', unit: '1', type: 'gauge', points: [...pts(1 - cpu, { state: 'idle', cpu: 'cpu0' }), ...pts(cpu * 0.8, { state: 'user', cpu: 'cpu0' }), ...pts(cpu * 0.2, { state: 'system', cpu: 'cpu0' })] },
    { name: 'system.memory.utilization', unit: '1', type: 'gauge', points: [...pts(mem, { state: 'used' }), ...pts(1 - mem, { state: 'free' })] },
    { name: 'system.memory.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(mem * 10e9, { state: 'used' }), ...pts((1 - mem) * 10e9, { state: 'free' })] },
    { name: 'system.filesystem.utilization', unit: '1', type: 'gauge', points: [...pts(disk, fsA), ...pts(0.3, fsB)] },
    { name: 'system.filesystem.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(disk * 100e9, { ...fsA, state: 'used' }), ...pts((1 - disk) * 100e9, { ...fsA, state: 'free' }), ...pts(30e9, { ...fsB, state: 'used' }), ...pts(70e9, { ...fsB, state: 'free' })] },
    { name: 'system.cpu.load_average.1m', unit: '{thread}', type: 'gauge', points: pts(load1) },
    { name: 'system.cpu.load_average.5m', unit: '{thread}', type: 'gauge', points: pts(load1 * 0.8) },
    { name: 'system.cpu.load_average.15m', unit: '{thread}', type: 'gauge', points: pts(load1 * 0.6) },
    { name: 'system.cpu.logical.count', unit: '{cpu}', type: 'sum', monotonic: false, int: true, points: pts(cpus) },
    { name: 'system.network.io', unit: 'By', type: 'sum', points: [...counter(rx, { direction: 'receive', device: 'eth0' }), ...counter(tx, { direction: 'transmit', device: 'eth0' })] },
  ]);
}

/** Sends the hosts { name: options } and checks the 200. */
export async function sendHosts(f, c, key, hosts) {
  const st = [];
  for (const [h, o] of Object.entries(hosts)) st.push((await ingest(c, key, 'metrics', hostBody(h, o))).status);
  f.check(`metrics of ${Object.keys(hosts).length} host(s) accepted (HTTP 200)`, st.every((x) => x === 200), st.join(','));
}

/** Waits for every host in /api/infra/hosts with CPU and network; returns { name: row }. */
export async function waitHosts(c, names, { timeout = 240000 } = {}) {
  const r = await until(async () => {
    const x = await c.get('/api/infra/hosts?range=15m');
    const by = Object.fromEntries((x.json || []).filter((h) => names.includes(h.host)).map((h) => [h.host, h]));
    return { done: names.every((n) => by[n] && by[n].cpu > 0 && by[n].net_rx > 0), by };
  }, { timeout, every: 5000 });
  return r.by || {};
}

/**
 * A k8s cluster. o: { nodes: [[name, ready, cpu]], pods: [[ns, pod, node, phase, cpu, restarts]], deps: [[ns, name, desired, available]] }.
 * phase: 1 Pending, 2 Running, 3 Succeeded, 4 Failed, 5 Unknown.
 */
export async function sendCluster(f, c, key, cluster, o) {
  const pts = (v) => [0, 30000, 60000, 90000].map((agoMs) => ({ agoMs: agoMs + 1000, value: v }));
  const res = (x) => ({ 'k8s.cluster.name': cluster, ...x });
  const bodies = [];
  for (const [n, ready, cpu] of o.nodes) bodies.push(otlpMetrics(res({ 'k8s.node.name': n }), [
    { name: 'k8s.node.condition_ready', unit: '1', type: 'gauge', int: true, points: pts(ready ? 1 : 0) },
    { name: 'k8s.node.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(cpu) },
    { name: 'k8s.node.memory.working_set', unit: 'By', type: 'gauge', points: pts(2e9) },
    { name: 'k8s.node.memory.available', unit: 'By', type: 'gauge', points: pts(6e9) }]));
  for (const [ns, pod, node, phase, cpu, restarts] of o.pods) {
    bodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.node.name': node }), [
      { name: 'k8s.pod.phase', unit: '', type: 'gauge', int: true, points: pts(phase) },
      { name: 'k8s.pod.cpu.usage', unit: '{cpu}', type: 'gauge', points: pts(cpu) },
      { name: 'k8s.pod.memory.working_set', unit: 'By', type: 'gauge', points: pts(256e6) }]));
    bodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.pod.name': pod, 'k8s.container.name': 'app' }), [
      { name: 'k8s.container.restarts', unit: '{restart}', type: 'gauge', int: true, points: [{ agoMs: 120000, value: 0 }, { agoMs: 45000, value: restarts }] }]));
  }
  for (const [ns, d, desired, avail] of o.deps || []) bodies.push(otlpMetrics(res({ 'k8s.namespace.name': ns, 'k8s.deployment.name': d }), [
    { name: 'k8s.deployment.desired', unit: '{pod}', type: 'gauge', int: true, points: pts(desired) },
    { name: 'k8s.deployment.available', unit: '{pod}', type: 'gauge', int: true, points: pts(avail) }]));
  const st = []; for (const b of bodies) st.push((await ingest(c, key, 'metrics', b)).status);
  f.check(`metrics of cluster ${cluster.replace(/^qa-s-[^-]+-/, '')} accepted (HTTP 200)`, st.every((x) => x === 200), st.join(','));
}

/** Waits for the cluster with every pod and node (and restarts > 0 when there are any). */
export async function waitCluster(c, cluster, o, { timeout = 240000 } = {}) {
  const r = await until(async () => {
    const x = await c.get(`/api/infra/kubernetes?range=15m&cluster=${encodeURIComponent(cluster)}`);
    const j = x.json || {};
    const okR = o.pods.filter((p) => p[5] > 0).every((p) => (j.pods || []).find((y) => y.pod === p[1])?.restarts >= p[5] - 0.5);
    return { done: (j.pods || []).length >= o.pods.length && (j.nodes || []).length >= o.nodes.length && (j.workloads || []).length >= (o.deps || []).length && okR, j };
  }, { timeout, every: 5000 });
  return r.j || {};
}

/**
 * Alignment of a table: per column, compares the th box with the td box (cell edge)
 * and the header text edge with the edge of the 1st row's content (left or right per the th text-align).
 */
export function measureTable(page, selector) {
  return page.evaluate((sel) => {
    const t = document.querySelector(sel);
    if (!t) return null;
    const box = (el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return b; };
    const ths = [...t.querySelectorAll('thead th')];
    const tds = [...(t.querySelector('tbody tr')?.children || [])];
    return ths.map((th, i) => {
      const td = tds[i]; if (!td) return { h: th.textContent.trim(), missing: true };
      const a = th.getBoundingClientRect(); const b = td.getBoundingClientRect();
      const align = getComputedStyle(th).textAlign;
      const right = align === 'right' || align === 'end';
      const ht = box(th); const dt = box(td);
      return { h: th.textContent.trim(), align: right ? 'right' : 'left', cellL: Math.abs(a.left - b.left), cellR: Math.abs(a.right - b.right), text: right ? Math.abs(ht.right - dt.right) : Math.abs(ht.left - dt.left), width: Math.round(a.width) };
    });
  }, selector);
}

/** Cell texts of the row (of table `sel`) that contains `text`. */
export function rowCells(page, text, sel = '#main table') {
  return page.evaluate((txt, s) => {
    const rows = [...document.querySelectorAll(`${s} tbody tr`)];
    const r = rows.find((x) => x.innerText.includes(txt));
    return r ? [...r.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim()) : null;
  }, text, sel);
}

/** Value of the KPI whose label starts with `label`. */
export function kpi(page, label) {
  return page.evaluate((l) => {
    const k = [...document.querySelectorAll('#main .kpi')].find((x) => x.querySelector('.kpi-label')?.innerText.trim().toLowerCase().startsWith(l.toLowerCase()));
    return k ? k.querySelector('.kpi-value').innerText.replace(/\s+/g, ' ').trim() : null;
  }, label);
}

/** Headers of table `sel`. */
export const heads = (page, sel = '#main table') => page.$$eval(`${sel} thead th`, (xs) => xs.map((x) => x.textContent.trim())).catch(() => []);
