// Writes the Get started > Kubernetes Helm values (node.yaml, cluster.yaml) and the
// secret command, read from the portal with the boutique environment's key.
//   node demos/snippet.mjs <out dir> [cluster name]
import { writeFileSync } from 'node:fs';
import { Suite } from '../lib/oop.mjs';
import { snippet } from '../lib/onboard.mjs';
import { login as loginAs } from '../lib/oop.mjs';
const login = (acc) => loginAs(acc.username, acc.password);
import { loadAccount } from './account.mjs';

// The same parsing as suites/onboarding/kubernetes-cluster (that file runs its suite on import).
function chartValues(code, clusterName) {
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

const [out, name = 'online-boutique'] = process.argv.slice(2);
const acc = loadAccount();
await new Suite('demos/snippet').run(async (s) => {
  const code = await snippet(s, await login(acc), 'kubernetes', { plain: acc.keys.boutique });
  const { node, cluster } = chartValues(code, name);
  writeFileSync(`${out}/node.yaml`, `${node}\n`, { mode: 0o600 });
  writeFileSync(`${out}/cluster.yaml`, `${cluster}\n`, { mode: 0o600 });
  writeFileSync(`${out}/secret.sh`, `${code.split('\n').find((l) => l.startsWith('kubectl create secret'))}\n`, { mode: 0o600 });
});
