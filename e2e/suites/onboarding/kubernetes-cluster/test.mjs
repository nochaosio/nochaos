import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { kindCluster, snippet, trySh } from '../../../lib/onboard.mjs';
import { browser } from '../../../lib/ui.mjs';

// The page shows node.yaml, then "cluster.yaml: same as node.yaml, with:" and the overrides.
export function chartValues(code, clusterName) {
  const lines = code.split('\n');
  const start = lines.findIndex((l) => l.startsWith('mode: daemonset'));
  const end = lines.findIndex((l, i) => i > start && l.startsWith('# cluster.yaml'));
  const node = lines.slice(start, end).join('\n').trim().replace('value: my-cluster', `value: ${clusterName}`);
  const over = lines.slice(end).filter((l) => !l.startsWith('#') && l.trim());
  const presets = over.slice(over.findIndex((l) => l.startsWith('presets:')));
  const cluster = node
    .replace('mode: daemonset', over.filter((l) => /^(mode|replicaCount):/.test(l)).join('\n'))
    .replace(/presets:\n(  .*\n)+/, `${presets.join('\n')}\n`);
  return { node, cluster };
}

await new Suite('onboarding/kubernetes-cluster').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const code = await snippet(s, c, 'kubernetes', key);
  const name = `e2e-${CFG.runId}`;
  const { node, cluster } = chartValues(code, name);
  s.check('snippet has the secret command, node.yaml and the cluster.yaml overrides', /kubectl create secret generic nochaos --from-literal=token=/.test(code) && node.includes('mode: daemonset') && cluster.includes('mode: deployment') && cluster.includes('clusterMetrics'), '');

  const k = kindCluster(s);
  // A local install's localhost URL, reached from the pods through a relay.
  writeFileSync(join(s.dir, 'node.yaml'), k.reach(node));
  writeFileSync(join(s.dir, 'cluster.yaml'), k.reach(cluster));
  const secret = code.split('\n').find((l) => l.startsWith('kubectl create secret'));
  const sec = trySh('bash', ['-c', secret], { env: k.env });
  s.check('secret created with the page\'s command', sec.ok, sec.out.slice(0, 200));
  trySh(CFG.helm, ['repo', 'add', 'open-telemetry', 'https://open-telemetry.github.io/opentelemetry-helm-charts'], { env: k.env });
  trySh(CFG.helm, ['repo', 'update', 'open-telemetry'], { env: k.env, timeout: 120000 });
  const ver = CFG.get('HELM_COLLECTOR_CHART', '') ? ['--version', CFG.get('HELM_COLLECTOR_CHART')] : [];
  for (const [rel, file] of [['nochaos-node', 'node.yaml'], ['nochaos-cluster', 'cluster.yaml']]) {
    const r = trySh(CFG.helm, ['upgrade', '--install', rel, 'open-telemetry/opentelemetry-collector', '-f', join(s.dir, file), '--wait', '--timeout', '5m', ...ver], { env: k.env, timeout: 400000 });
    s.check(`helm install ${rel}`, r.ok, r.out.slice(-300));
  }
  const pods = k.tryKubectl('get', 'pods', '-l', 'app.kubernetes.io/name=opentelemetry-collector', '-o', 'jsonpath={range .items[*]}{.metadata.name}={.status.phase} {end}');
  s.check('collector pods running', pods.ok && /Running/.test(pods.out) && !/Pending|Failed|CrashLoop/.test(pods.out), pods.out);
  await sleep(60000);
  for (const p of (pods.out || '').split(' ').filter(Boolean).map((x) => x.split('=')[0])) {
    const l = k.tryKubectl('logs', p, '--tail', '300');
    writeFileSync(join(s.dir, `${p}.log`), l.out || '');
    s.check(`${p.replace(/-[a-z0-9]+(-[a-z0-9]+)?$/, '')}: no export or scrape errors`, !/Exporting failed|permanent error|x509|connection refused|status code:? 40[13]|\b40[13] (Forbidden|Unauthorized)/i.test(l.out || ''), (l.out?.match(/.*(Exporting failed|error).*/i) || [''])[0].slice(0, 250));
  }

  const kd = await until(async () => {
    const r = await c.get(`/api/infra/kubernetes?range=15m&cluster=${name}`);
    const j = r.json || {};
    return { done: (j.nodes || []).length > 0 && (j.pods || []).length > 3 && (j.workloads || []).length > 0, j };
  }, { timeout: 240000, every: 10000 });
  const j = kd.j || {};
  const n0 = (j.nodes || [])[0] || {};
  s.check('cluster listed', (j.clusters || []).includes(name), JSON.stringify(j.clusters));
  s.check('node ready', n0.ready === true, JSON.stringify(n0));
  s.check('node CPU and memory', n0.cpu > 0 && n0.mem_used > 0 && n0.mem_total > n0.mem_used, `${n0.cpu} cores · ${n0.mem_used}/${n0.mem_total}`);
  const sys = (j.pods || []).filter((p) => p.namespace === 'kube-system');
  s.check('kube-system pods running', sys.length >= 4 && sys.every((p) => p.phase === 'Running'), sys.map((p) => `${p.pod}:${p.phase}`).join(' '));
  s.check('pod CPU and memory from kubeletstats', sys.some((p) => p.cpu > 0 && p.memory > 0));
  const dns = (j.workloads || []).find((w) => w.name === 'coredns');
  s.check('CoreDNS deployment 2/2', dns && dns.desired === 2 && dns.available === 2, JSON.stringify(dns));
  s.check('kube-proxy daemonset', (j.workloads || []).some((w) => w.name === 'kube-proxy' && /daemon/i.test(w.kind)), (j.workloads || []).map((w) => `${w.kind}/${w.name}`).join(' '));
  s.check('summary: 1 node, 1 ready', j.summary?.nodes === 1 && j.summary?.nodes_ready === 1, JSON.stringify(j.summary));
  const { visit } = await browser(s, c);
  await visit(`/infrastructure/kubernetes?cluster=${name}`, { expect: ['coredns', 'kube-system'] });
});
