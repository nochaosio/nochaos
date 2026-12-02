// Infrastructure > Hosts: metrics in the hostmetrics receiver format, exact values.
import { CFG, ingest, otlpMetrics, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const host = `qa-host-${CFG.runId}`;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const SPEC = {
  title: 'Infrastructure > Hosts',
  objetivo: 'Verify that a host sent in the hostmetrics receiver format shows in the list and in the detail with exact CPU, memory, disk, load, network and filesystems.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send 4 points (every 30 s) of each host metric', 'Query `GET /api/infra/hosts?range=15m` and the detail', 'Nonexistent host and a name with PromQL injection', 'Open `/infrastructure/hosts` (filtered) and the detail; empty state'],
  entrada: `- \`host.name=qa-host-<RUN>\`, \`os.type=linux\`
- \`system.cpu.utilization\`: idle 0.75, user 0.20, system 0.05
- \`system.memory.utilization\` used 0.6; \`system.memory.usage\` used 6e9, free 4e9
- \`system.filesystem.utilization\` / 0.42 (ext4), /data 0.9 (xfs); usage / used 42e9 free 58e9
- load 1m/5m/15m 1.5/1.2/0.9; \`system.cpu.logical.count\` 4
- \`system.network.io\` receive 1000 B/s, transmit 500 B/s`,
  esperado: ['CPU 0.25; memory 0.6; total 10 GB; fullest disk 0.9; load1 1.5; 4 CPUs; network 1000/500 B/s; os linux', 'detail with the 2 filesystems and / with 100 GB', 'nonexistent host with no series; injection rejected with 400', 'screen shows the host and /data'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const pts = (v, a = {}) => [0, 30000, 60000, 90000].map((agoMs) => ({ agoMs: agoMs + 1000, value: v, attrs: a }));
  const counter = (rate, a) => [120000, 90000, 60000, 30000, 0].map((agoMs) => ({ agoMs: agoMs + 1000, value: (200000 - agoMs) / 1000 * rate, attrs: a }));
  const fsA = { mountpoint: '/', type: 'ext4', device: '/dev/sda1' }; const fsB = { mountpoint: '/data', type: 'xfs', device: '/dev/sdb1' };
  const m = [
    { name: 'system.cpu.utilization', unit: '1', type: 'gauge', points: [...pts(0.75, { state: 'idle', cpu: 'cpu0' }), ...pts(0.2, { state: 'user', cpu: 'cpu0' }), ...pts(0.05, { state: 'system', cpu: 'cpu0' })] },
    { name: 'system.memory.utilization', unit: '1', type: 'gauge', points: [...pts(0.6, { state: 'used' }), ...pts(0.4, { state: 'free' })] },
    { name: 'system.memory.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(6e9, { state: 'used' }), ...pts(4e9, { state: 'free' })] },
    { name: 'system.filesystem.utilization', unit: '1', type: 'gauge', points: [...pts(0.42, fsA), ...pts(0.9, fsB)] },
    { name: 'system.filesystem.usage', unit: 'By', type: 'sum', monotonic: false, points: [...pts(42e9, { ...fsA, state: 'used' }), ...pts(58e9, { ...fsA, state: 'free' }), ...pts(90e9, { ...fsB, state: 'used' }), ...pts(10e9, { ...fsB, state: 'free' })] },
    { name: 'system.cpu.load_average.1m', unit: '{thread}', type: 'gauge', points: pts(1.5) },
    { name: 'system.cpu.load_average.5m', unit: '{thread}', type: 'gauge', points: pts(1.2) },
    { name: 'system.cpu.load_average.15m', unit: '{thread}', type: 'gauge', points: pts(0.9) },
    { name: 'system.cpu.logical.count', unit: '{cpu}', type: 'sum', monotonic: false, int: true, points: pts(4) },
    { name: 'system.network.io', unit: 'By', type: 'sum', points: [...counter(1000, { direction: 'receive', device: 'eth0' }), ...counter(500, { direction: 'transmit', device: 'eth0' })] },
  ];
  const r = await ingest(c, key, 'metrics', otlpMetrics({ 'host.name': host, 'os.type': 'linux', 'service.name': 'otelcol' }, m));
  f.check('host metrics accepted', r.status === 200, `HTTP ${r.status}`);
  const hl = await until(async () => { const x = await c.get('/api/infra/hosts?range=15m'); const h = (x.json?.hosts || x.json || []).find?.((y) => y.host === host); return { done: h && h.cpu > 0 && h.net_rx > 0, h }; }, { timeout: 180000 });
  const h = hl.h || {};
  f.check('host listed and up', h.host === host && h.up === true, JSON.stringify(h).slice(0, 160));
  f.check('CPU = 1 - idle = 0.25', near(h.cpu, 0.25), h.cpu);
  f.check('memory 0.6 and total 10 GB', near(h.memory, 0.6) && near(h.mem_total, 10e9, 1), `${h.memory} / ${h.mem_total}`);
  f.check('fullest disk 0.9', near(h.disk, 0.9), h.disk);
  f.check('load1 1.5 and 4 CPUs', near(h.load1, 1.5) && h.cpus === 4, `${h.load1} / ${h.cpus}`);
  f.check('network 1000 B/s in, 500 B/s out', near(h.net_rx, 1000, 50) && near(h.net_tx, 500, 25), `${h.net_rx} / ${h.net_tx}`);
  f.check('os linux', h.os === 'linux', h.os);
  const hd = await c.get(`/api/infra/hosts/${encodeURIComponent(host)}?range=15m`);
  const fs = hd.json?.filesystems || [];
  f.check('detail: 2 filesystems, /data 0.9', fs.length === 2 && fs.some((x) => x.mountpoint === '/data' && near(x.utilization, 0.9)), JSON.stringify(fs).slice(0, 160));
  f.check('detail: / with 100 GB', fs.some((x) => x.mountpoint === '/' && near(x.size, 100e9, 1)), JSON.stringify(fs.find((x) => x.mountpoint === '/')));
  const unk = await c.get('/api/infra/hosts/qa-host-does-not-exist?range=15m');
  f.check('nonexistent host: 404 or no series', unk.status === 404 || (unk.status === 200 && ['cpu', 'memory', 'network', 'filesystems'].every((k) => (unk.json?.[k] || []).length === 0)), `HTTP ${unk.status}`);
  f.check('PromQL injection in the name rejected (400)', (await c.get(`/api/infra/hosts/${encodeURIComponent('x"}) or vector(1')}?range=15m`)).status === 400);
  const filt = async (p) => { const el = await p.$('input[placeholder^="Filter by host"]'); if (el) { await el.type(host); await new Promise((x) => setTimeout(x, 800)); } };
  await f.screen('/infrastructure/hosts?range=15m', { label: 'Hosts', expect: [host], before: filt,
    crops: [{ name: 'hosts-table', selector: '#main table', caption: 'Run host with CPU, memory, disk, load and network' }, { name: 'hosts-kpis', text: 'Hosts reporting', container: '.kpis, .grid', caption: 'Hosts KPIs' }] });
  await f.screen(`/infrastructure/hosts/${encodeURIComponent(host)}?range=15m`, { label: 'Host detail', expect: [host, '/data'],
    crops: [{ name: 'host-filesystems', text: '/data', container: 'table', caption: 'Filesystems / (42 %) and /data (90 %)' }, { name: 'host-cpu', text: 'CPU utilization', caption: 'CPU chart' }] });
  await f.emptyState('/infrastructure/hosts?range=15m&env=qa-vazio', { label: 'Hosts with no data', want: /No hosts reporting/i, crop: { name: 'hosts-empty', text: 'No hosts reporting', caption: 'Empty state' } });
});
