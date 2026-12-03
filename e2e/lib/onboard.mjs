// Shared steps of the onboarding methods: take the snippet exactly as the
// Get started page shows it, put the run's key in, and run real agents in
// Docker or kind, removed when the suite ends.
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG } from './oop.mjs';
import { browser, setupSnippet } from './ui.mjs';

// reachable points a snippet at the ingestion address containers can reach
// (OOP_CONTAINER_INGEST), for an install that only listens on the loopback.
export function reachable(text, c) {
  return CFG.containerIngest ? text.split(c.shownIngest).join(CFG.containerIngest.replace(/\/$/, '')) : text;
}

// host: the snippet runs on this machine, not in a container: the ingestion
// address stays the one the page shows.
export async function snippet(s, c, method, key, { proto, screenshot = true, host = false } = {}) {
  const { page } = await browser(s, c);
  const raw = await setupSnippet(page, method, { proto });
  if (screenshot) {
    const file = join(s.dir, `setup-${method}${proto ? `-${proto}` : ''}.png`);
    await page.screenshot({ path: file });
    s.shots.push(file);
  }
  s.check(`Get started shows the ${method}${proto ? ` (${proto})` : ''} snippet`, raw.trim().length > 40 && raw.includes(c.shownIngest.replace(/^https?:\/\//, '')), `${raw.length} chars`);
  s.check('snippet asks for the API key', raw.includes('<YOUR_API_KEY>'), raw.includes('<YOUR_API_KEY>') ? '' : 'no placeholder');
  const withKey = raw.split('<YOUR_API_KEY>').join(key.plain);
  const code = host ? withKey : reachable(withKey, c);
  writeFileSync(join(s.dir, `snippet-${method}${proto ? `-${proto}` : ''}.txt`), raw);
  return code;
}

export function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, ...opts });
}

export function trySh(cmd, args, opts = {}) {
  try { return { ok: true, out: sh(cmd, args, opts) }; } catch (e) { return { ok: false, out: `${e.stdout || ''}${e.stderr || ''}`.slice(-2000), code: e.status }; }
}

// docker run -d with a name, removed at cleanup; returns the name.
/**
 * Whether an ingestion URL names this machine (a local install). Containers
 * then need the host's network: on a bridge, localhost is the container
 * itself, and a local install publishes its ports on 127.0.0.1 only.
 */
export function isLocal(url) {
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);
}

export function container(s, name, args) {
  const n = `${name}-${CFG.runId}`;
  trySh(CFG.docker, ['rm', '-f', n]);
  sh(CFG.docker, ['run', '-d', '--name', n, ...args]);
  s.onCleanup(() => {
    const logs = trySh('sh', ['-c', `${CFG.docker} logs --tail 300 ${n} 2>&1`]);
    writeFileSync(join(s.dir, `${name}.log`), logs.out || '');
    trySh(CFG.docker, ['rm', '-f', n]);
  });
  return n;
}

// The collector logs to stderr: both streams.
export const dockerLogs = (n) => trySh('sh', ['-c', `${CFG.docker} logs ${n} 2>&1`]).out || '';

// Runs a command with output streamed to a log file; resolves with the exit code.
export function run(s, label, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const out = [];
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => out.push(d));
    p.on('close', (code) => {
      const text = Buffer.concat(out).toString();
      writeFileSync(join(s.dir, `${label}.log`), text);
      resolve({ code, text });
    });
  });
}

// A kind cluster shared by the Kubernetes methods (KEEP_KIND=1 keeps it).
export function kindCluster(s) {
  const name = CFG.kindCluster;
  const have = trySh(CFG.kind, ['get', 'clusters']).out?.split('\n').includes(name);
  if (!have) sh(CFG.kind, ['create', 'cluster', '--name', name, '--wait', '120s'], { timeout: 600000 });
  const kubeconfig = join(s.dir, 'kubeconfig');
  writeFileSync(kubeconfig, sh(CFG.kind, ['get', 'kubeconfig', '--name', name]));
  if (!CFG.keepKind) s.onCleanup(() => trySh(CFG.kind, ['delete', 'cluster', '--name', name], { timeout: 300000 }));
  const env = { ...process.env, KUBECONFIG: kubeconfig };
  return {
    name, kubeconfig, env,
    reach: (text) => kindReach(s, CFG.get('KIND_NETWORK', 'kind'), text),
    kubectl: (...a) => sh(CFG.kubectlBin, a, { env, timeout: 300000 }),
    tryKubectl: (...a) => trySh(CFG.kubectlBin, a, { env, timeout: 300000 }),
    helm: (...a) => sh(CFG.helm, a, { env, timeout: 600000 }),
    apply: (yaml) => sh(CFG.kubectlBin, ['apply', '-f', '-'], { env, input: yaml, stdio: ['pipe', 'pipe', 'pipe'], timeout: 300000 }),
  };
}

/**
 * Makes the local ingestion URLs in text (a values file, an Instrumentation)
 * reachable from the pods of a kind cluster. A local install publishes its
 * ports on 127.0.0.1 only, and inside a pod localhost is the pod: a relay
 * container joins the installation's network and the kind network, and the
 * URLs are rewritten to its address there. Other URLs are left as they are.
 */
export function kindReach(s, network, text) {
  const ports = [...new Set([...text.matchAll(/\b(?:localhost|127\.0\.0\.1):(\d+)/g)].map((m) => m[1]))];
  let out = text;
  for (const port of ports) {
    const owner = trySh(CFG.docker, ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}']).out?.trim().split('\n')[0];
    if (!owner) continue; // nothing local publishes it: not the installation
    const inner = trySh(CFG.docker, ['inspect', '-f', `{{range $p, $b := .NetworkSettings.Ports}}{{range $b}}{{if eq .HostPort "${port}"}}{{$p}}{{end}}{{end}}{{end}}`, owner]).out?.trim().split('/')[0];
    const net = trySh(CFG.docker, ['inspect', '-f', '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}\n{{end}}', owner]).out?.trim().split('\n')[0];
    if (!inner || !net) continue;
    const relay = container(s, `kind-relay-${port}`, ['--network', net, CFG.get('SOCAT_IMAGE', 'alpine/socat:1.8.0.3'),
      `TCP-LISTEN:${port},fork,reuseaddr`, `TCP:${owner}:${inner}`]);
    sh(CFG.docker, ['network', 'connect', network, relay]);
    const ip = sh(CFG.docker, ['inspect', '-f', `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, relay]).trim();
    out = out.replace(new RegExp(`\\b(?:localhost|127\\.0\\.0\\.1):${port}\\b`, 'g'), `${ip}:${port}`);
  }
  return out;
}
