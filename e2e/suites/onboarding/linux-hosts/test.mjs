import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, hostname, totalmem } from 'node:os';
import { join } from 'node:path';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { container, dockerLogs, isLocal, snippet } from '../../../lib/onboard.mjs';
import { browser } from '../../../lib/ui.mjs';

await new Suite('onboarding/linux-hosts').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const raw = await snippet(s, c, 'hosts', key);
  s.check('snippet reads the key from NOCHAOS_TOKEN', raw.includes('${env:NOCHAOS_TOKEN}') && raw.includes(`# NOCHAOS_TOKEN=${key.plain}`));
  s.check('snippet documents the container root path', raw.includes('# root_path: /hostfs'));
  const config = raw.replace('# root_path: /hostfs', 'root_path: /hostfs');
  const file = join(s.dir, 'config.yaml');
  writeFileSync(file, config);
  // A local install: the host's network (the exporter reaches localhost),
  // where the container cannot take a hostname of its own: it reports this
  // machine's.
  const local = isLocal(c.ingest);
  const host = local ? hostname() : `e2e-host-${CFG.runId}`;
  const col = container(s, 'otelcol-host', [...(local ? ['--network', 'host'] : ['--hostname', host]), '-e', `NOCHAOS_TOKEN=${key.plain}`, '-v', '/:/hostfs:ro', '-v', `${file}:/etc/otelcol-contrib/config.yaml:ro`, CFG.collectorImage]);
  const boot = (await until(async () => { const l = dockerLogs(col); return { done: /Everything is ready|Error: /.test(l), l }; }, { timeout: 60000, every: 2000 })).l || '';
  s.check('collector starts with the shown config', /Everything is ready/i.test(boot) && !/Error: |failed to get config|unknown type/i.test(boot), boot.split('\n').filter((l) => /error|ready|unknown/i.test(l)).slice(0, 2).join(' | ').slice(0, 300));
  const runS = Number(CFG.get('HOSTS_RUN_S', '75'));
  await sleep(runS * 1000);
  const logs = dockerLogs(col);
  s.check('collector exported without errors', !/Exporting failed|permanent error|x509|connection refused|status code:? 40[13]|\b40[13] (Forbidden|Unauthorized)/i.test(logs), (logs.match(/.*(Exporting failed|error).*/i) || [''])[0].slice(0, 300));

  const h = await until(async () => {
    const r = await c.get('/api/infra/hosts?range=15m');
    const row = (r.json?.hosts || r.json || []).find?.((x) => x.host === host);
    return { done: row && row.net_rx > 0 && row.cpu > 0, row };
  }, { timeout: 120000 });
  const row = h.row || {};
  s.check('host listed and up', row.host === host && row.up, JSON.stringify(row).slice(0, 250));
  s.check('cpu utilization in (0, 1]', row.cpu > 0 && row.cpu <= 1, row.cpu);
  s.check(`logical CPUs = ${cpus().length}`, row.cpus === cpus().length, row.cpus);
  s.check('memory total matches the machine (±3 %)', Math.abs(row.mem_total - totalmem()) / totalmem() < 0.03, `${(row.mem_total / 2 ** 30).toFixed(1)} GiB vs ${(totalmem() / 2 ** 30).toFixed(1)} GiB`);
  s.check('memory utilization in (0, 1)', row.memory > 0 && row.memory < 1, row.memory);
  s.check('load average reported', row.load1 >= 0 && row.load1 != null, row.load1);
  s.check('network traffic rate', row.net_rx > 0 && row.net_tx > 0, `${row.net_rx} / ${row.net_tx} B/s`);
  s.check('os linux', row.os === 'linux', row.os);
  const d = (await c.get(`/api/infra/hosts/${host}?range=15m`)).json || {};
  const mounts = (d.filesystems || []).map((f) => f.mountpoint);
  const realMounts = readFileSync('/proc/mounts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter(Boolean);
  s.check('filesystems: the host root is reported as /', mounts.includes('/'), mounts.join(' '));
  s.check('filesystems: only real mount points of the host (no /hostfs prefix)', mounts.length > 0 && mounts.every((m) => !m.startsWith('/hostfs') && realMounts.includes(m)), mounts.join(' '));
  s.check('cpu by state series', (d.cpu_state || []).length > 0);
  const { visit } = await browser(s, c);
  await visit(`/infrastructure/hosts/${host}`, { expect: [host] });
});
