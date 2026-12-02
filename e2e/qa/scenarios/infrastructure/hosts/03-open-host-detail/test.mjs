// Infrastructure > Hosts, scenario 03: clicking the host opens the detail with the charts and
// the filesystems table with the values sent; the breadcrumb goes back to the list.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { near, rowCells, sendHosts, waitHosts } from '../../_data.mjs';

const host = name('app');
await scenario(import.meta.url, {
  title: 'Infrastructure > Hosts: open the detail of a host',
  objetivo: 'From the inventory to the host: clicking the row leads to the CPU, memory, load, network and disk charts and to the filesystems, like the Datadog host dashboard or the New Relic Host view.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send hostmetrics for host `app`', 'Open Infrastructure > Hosts (range 15m) and filter by the host', 'Click the row', 'Check URL, title, the 5 charts and the filesystems table', 'Click "Hosts" in the breadcrumb'],
  entrada: '- `qa-s-<RUN>-app`: CPU 0.25, memory 0.6, disk `/` 0.42 (ext4, 100 GB) and `/data` 0.30 (xfs, 100 GB)',
  esperado: ['URL `/infrastructure/hosts/qa-s-<RUN>-app` keeping `range=15m`', 'Cards CPU utilization, Memory utilization, Load average, Network drawn; Disk I/O (not sent) with "No data in this time range"', 'Filesystems: `/` ext4 93.1 GB 42%, `/data` xfs 93.1 GB 30% (100e9 bytes in base 1024)', 'Breadcrumb "Hosts" goes back to the list'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendHosts(f, c, key, { [host]: { cpu: 0.25, mem: 0.6, disk: 0.42 } });
  await waitHosts(c, [host]);
  const d = await c.get(`/api/infra/hosts/${encodeURIComponent(host)}?range=15m`);
  const fs = d.json?.filesystems || [];
  f.check('API: 2 filesystems, / 0.42 and /data 0.30, 100 GB each', fs.length === 2 && near(fs.find((x) => x.mountpoint === '/')?.utilization, 0.42) && near(fs.find((x) => x.mountpoint === '/data')?.utilization, 0.3) && fs.every((x) => near(x.size, 100e9, 1)), JSON.stringify(fs).slice(0, 200));
  f.check('API: CPU series by state and memory series', (d.json?.cpu_state || []).length >= 2 && (d.json?.memory || []).length >= 1, `${(d.json?.cpu_state || []).length} / ${(d.json?.memory || []).length}`);
  const t = await f.desk('/infrastructure/hosts?range=15m');
  await t.type('Filter by host', host);
  await t.clickRow(host);
  t.expectUrl(new RegExp(`/infrastructure/hosts/${host}`), 'detail URL with the host name');
  t.expectUrl(/range=15m/, 'the chosen range (15m) carries over to the detail');
  await t.see([host, 'CPU utilization', 'Memory utilization', 'Load average', 'Network', 'Disk I/O', 'Filesystems']);
  const charts = await t.page.evaluate(() => [...document.querySelectorAll('#main section')].filter((x) => x.querySelector('.chart')).map((x) => [x.querySelector('h2')?.textContent.trim() || '', !!x.querySelector('.chart canvas'), !!x.querySelector('.chart-empty')]));
  const drawn = (re) => charts.some(([h, cv, em]) => re.test(h) && cv && !em);
  f.ui('CPU, memory, load and network charts drawn (canvas, no "No data")', [/^CPU/, /^Memory/, /^Load/, /^Network/].every(drawn), JSON.stringify(charts));
  const io = charts.find(([h]) => /^Disk I\/O/.test(h));
  f.ui('Disk I/O with no metric sent: says "No data in this time range"', io && io[2], JSON.stringify(io));
  const root = await rowCells(t.page, 'ext4', '#main section:has(th) table');
  const data = await rowCells(t.page, 'xfs', '#main section:has(th) table');
  f.ui('filesystem /: ext4, 93.1 GB, 42%', root?.join('|') === '/|ext4|93.1 GB|42%', root?.join(' | '));
  f.ui('filesystem /data: xfs, 93.1 GB, 30%', data?.join('|') === '/data|xfs|93.1 GB|30%', data?.join(' | '));
  await t.shot('filesystems', { text: 'Mount point', container: 'section' }, 'Filesystems of the host');
  await t.shot('cpu', { text: 'CPU utilization', container: 'section' }, 'CPU by state');
  await t.click('Hosts', { within: 'nav.crumbs', exact: true, label: 'click "Hosts" in the breadcrumb' });
  const back = new URL(t.page.url()).pathname;
  f.ui('breadcrumb goes back to /infrastructure/hosts', back === '/infrastructure/hosts', back);
  t.clean();
});
