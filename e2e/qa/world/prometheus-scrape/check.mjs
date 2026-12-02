// Prometheus scrape scenario: values read back through PromQL equal what /metrics exposes.
import { login, suite, poll, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-prom-${run}`;
const s = suite('prometheus-scrape');
await s.run(async () => {
  const c = await login();
  const names = await poll(async () => (await c.promql(`count by (__name__) ({service_name=~"${svc}-.*"})`)).map((x) => x.metric.__name__).sort(), (n) => n.length >= 8, { timeout: 180000 });
  s.info('metric names stored', names.join(' '));
  const one = async (q) => (await c.promql(q)).map((x) => ({ l: x.metric, v: Number(x.value[1]) }));
  const app = `service_name="${svc}-app"`;
  const orders = await one(`shop_orders_total{${app}}`);
  const by = Object.fromEntries(orders.map((x) => [x.l.status, x.v]));
  s.check('counter shop_orders_total kept its name and labels (paid 42, failed 3)', by.paid === 42 && by.failed === 3, JSON.stringify(by) || names.filter((n) => /orders/.test(n)).join(','));
  const q = await one(`shop_queue_depth{${app}}`);
  s.check('gauge shop_queue_depth = 7', q.length === 1 && q[0].v === 7, JSON.stringify(q.map((x) => x.v)));
  const cnt = await one(`shop_checkout_seconds_count{${app}}`);
  const sum = await one(`shop_checkout_seconds_sum{${app}}`);
  s.check('histogram count 10, sum 4.5', cnt[0]?.v === 10 && sum[0]?.v === 4.5, `count ${cnt[0]?.v} sum ${sum[0]?.v}`);
  const b = Object.fromEntries((await one(`shop_checkout_seconds_bucket{${app}}`)).map((x) => [x.l.le, x.v]));
  s.check('histogram buckets cumulative 2/6/9/10', b['0.1'] === 2 && b['0.5'] === 6 && b['1'] === 9 && b['+Inf'] === 10, JSON.stringify(b));
  const p50 = await one(`histogram_quantile(0.5, sum by (le) (shop_checkout_seconds_bucket{${app}}))`);
  s.check('histogram_quantile(0.5) = 0.4 (linear inside 0.1..0.5)', Math.abs((p50[0]?.v ?? -1) - 0.4) < 1e-9, p50[0]?.v);
  const info = await one(`shop_build_info{${app}}`);
  s.check('info gauge keeps version and commit labels', info[0]?.l.version === '3.2.1' && info[0]?.l.commit === 'abc123', JSON.stringify(info[0]?.l || {}));
  const up = await one(`up{${app}}`);
  s.check('scrape health: up = 1 for the app job', up[0]?.v === 1, JSON.stringify(up.map((x) => x.v)));

  const node = `service_name="${svc}-node"`;
  const mem = await one(`node_memory_MemTotal_bytes{${node}}`);
  s.check('node_exporter: MemTotal equals the host /proc/meminfo', mem[0]?.v === Number(process.env.HOST_MEMTOTAL), `${mem[0]?.v} vs ${process.env.HOST_MEMTOTAL}`);
  const cpus = await one(`count(count by (cpu) (node_cpu_seconds_total{${node}}))`);
  s.check('node_exporter: one cpu label per host CPU', cpus[0]?.v === Number(process.env.HOST_CPUS), `${cpus[0]?.v} vs ${process.env.HOST_CPUS}`);
  const relabel = names.filter((n) => n.startsWith('node_') && !/^node_(memory_MemTotal_bytes|cpu_seconds_total|filesystem_size_bytes|load1|uname_info|boot_time_seconds)$/.test(n));
  s.check('metric_relabel_configs keep-list honoured (no other node_* series)', relabel.length === 0, relabel.join(','));
  await shots(c, 'prometheus-scrape', [
    { path: `/metrics?q=${encodeURIComponent(`shop_orders_total{${app}}`)}&range=15m`, settle: 6000, name: 'metrics-orders' },
    { path: `/metrics?q=${encodeURIComponent(`node_memory_MemTotal_bytes{${node}}`)}&range=15m`, settle: 6000, name: 'metrics-node' },
  ]);
});
