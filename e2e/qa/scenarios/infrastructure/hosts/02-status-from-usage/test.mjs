// Infrastructure > Hosts, scenario 02: each host's status follows its most used resource
// (Healthy, High usage, Critical usage) and the list goes from busiest to least busy.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { near, rowCells, sendHosts, waitHosts } from '../../_data.mjs';

const ok = name('ok'); const busy = name('cpu-alta'); const full = name('disco-cheio');
const run = ok.replace(/-ok$/, '');
await scenario(import.meta.url, {
  title: 'Infrastructure > Hosts: status from CPU, memory and disk usage',
  objetivo: 'Someone looking at the host list sees right away which hosts are under pressure: the status badge and the cell color follow the thresholds (75 % warning, 90 % critical) and the order puts the busiest first.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 3 hosts with known usage', 'Check the values in the API', 'Open Infrastructure > Hosts and filter by `<RUN>`', 'Read the status and the numbers of each row', 'Check the order of the rows'],
  entrada: '- `ok`: CPU 0.20, memory 0.50, disk 0.40, load 0.5, network 2000/1000 B/s\n- `cpu-alta`: CPU 0.80, memory 0.50, disk 0.40\n- `disco-cheio`: CPU 0.10, memory 0.30, disk 0.95',
  esperado: ['ok = Healthy, cpu-alta = High usage, disco-cheio = Critical usage', 'Cells: 20%/50%/40%, 80%, 95%; load 0.50; network 2.0 KB/s and 1000 B/s', 'Order by CPU: cpu-alta, ok, disco-cheio'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendHosts(f, c, key, { [ok]: { cpu: 0.2, mem: 0.5, disk: 0.4, load1: 0.5, rx: 2000, tx: 1000 }, [busy]: { cpu: 0.8, mem: 0.5, disk: 0.4 }, [full]: { cpu: 0.1, mem: 0.3, disk: 0.95 } });
  const by = await waitHosts(c, [ok, busy, full]);
  f.check('API: CPU 0.20 / 0.80 / 0.10', near(by[ok]?.cpu, 0.2) && near(by[busy]?.cpu, 0.8) && near(by[full]?.cpu, 0.1), [ok, busy, full].map((h) => by[h]?.cpu).join(' / '));
  f.check('API: disk of disco-cheio 0.95', near(by[full]?.disk, 0.95), by[full]?.disk);
  f.check('API: network of ok 2000 / 1000 B/s', near(by[ok]?.net_rx, 2000, 100) && near(by[ok]?.net_tx, 1000, 50), `${by[ok]?.net_rx} / ${by[ok]?.net_tx}`);
  const t = await f.desk('/infrastructure/hosts?range=15m');
  await t.type('Filter by host', run);
  await t.see([ok, busy, full]);
  const heads = await t.page.$$eval('#main table thead th', (xs) => xs.map((x) => x.innerText.trim().toLowerCase()));
  const col = (h) => heads.indexOf(h);
  const r1 = await rowCells(t.page, ok); const r2 = await rowCells(t.page, busy); const r3 = await rowCells(t.page, full);
  f.ui('ok: Healthy', r1?.[col('status')] === 'Healthy', r1?.[col('status')]);
  f.ui('cpu-alta: High usage', r2?.[col('status')] === 'High usage', r2?.[col('status')]);
  f.ui('disco-cheio: Critical usage', r3?.[col('status')] === 'Critical usage', r3?.[col('status')]);
  f.ui('ok: CPU 20%, memory 50%, disk 40%', r1?.[col('cpu')] === '20%' && r1?.[col('memory')] === '50%' && r1?.[col('disk')] === '40%', `${r1?.[col('cpu')]} ${r1?.[col('memory')]} ${r1?.[col('disk')]}`);
  f.ui('ok: load 0.50', r1?.[col('load 1m')] === '0.50', r1?.[col('load 1m')]);
  const netIn = col('net in') >= 0 ? r1?.[col('net in')] : r1?.[col('network in / out')];
  const netOut = col('net out') >= 0 ? r1?.[col('net out')] : '';
  f.ui('ok: inbound network 2.0 KB/s', /^(1\.9|2\.0) KB\/s/.test(netIn || ''), netIn);
  if (col('net out') >= 0) f.ui('ok: outbound network 1000 B/s (Net out column)', /^(9[5-9]\d|10[0-4]\d) B\/s$/.test(netOut), netOut);
  f.ui('cpu-alta: 80%', r2?.[col('cpu')] === '80%', r2?.[col('cpu')]);
  f.ui('disco-cheio: disk 95%', r3?.[col('disk')] === '95%', r3?.[col('disk')]);
  const colors = await t.page.evaluate((h) => {
    const r = [...document.querySelectorAll('#main table tbody tr')].find((x) => x.innerText.includes(h));
    const n = r?.querySelectorAll('td.util .num'); return n ? [...n].map((x) => getComputedStyle(x).fontWeight) : [];
  }, full);
  f.ui('disk 95% highlighted (bold), CPU and memory normal', colors[2] >= 600 && colors[0] < 600, colors.join(','));
  const order = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.querySelector('td b')?.innerText.trim()));
  f.ui('order: highest CPU first (cpu-alta, ok, disco-cheio)', order.join() === [busy, ok, full].join(), order.map((x) => x?.replace(`${run}-`, '')).join(', '));
  await t.shot('status', { selector: '#main table' }, 'Healthy, High usage and Critical usage');
  t.clean();
});
