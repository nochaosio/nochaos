import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { kindCluster, snippet, trySh } from '../../../lib/onboard.mjs';

const app = (name, lang, image, command) => `apiVersion: apps/v1
kind: Deployment
metadata: { name: ${name} }
spec:
  replicas: 1
  selector: { matchLabels: { app: ${name} } }
  template:
    metadata:
      labels: { app: ${name} }
      annotations: { instrumentation.opentelemetry.io/inject-${lang}: "nochaos" }
    spec:
      containers:
        - name: app
          image: ${image}
          env: [{ name: OTEL_SERVICE_NAME, value: ${name} }]
          command: ["sh", "-c", ${JSON.stringify(command)}]
`;
// Each app serves HTTP on 8080 and calls itself once a second.
const NODE = `node -e "const h=require('http');h.createServer((q,r)=>{r.end('ok')}).listen(8080,()=>setInterval(()=>h.get('http://127.0.0.1:8080/orders',r=>r.resume()),1000))"`;
const PY = `pip install -q flask && python -c "
import threading,time,urllib.request
from flask import Flask
app=Flask(__name__)
@app.get('/orders')
def orders(): return 'ok'
def loop():
    time.sleep(3)
    while True:
        urllib.request.urlopen('http://127.0.0.1:8080/orders').read(); time.sleep(1)
threading.Thread(target=loop,daemon=True).start()
app.run(host='0.0.0.0',port=8080)
"`;

await new Suite('onboarding/k8s-operator').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const code = await snippet(s, c, 'k8s', key);
  const lines = code.split('\n');
  const secretCmd = lines.slice(lines.findIndex((l) => l.startsWith('kubectl create secret')), lines.findIndex((l) => l.startsWith('# 2.'))).join('\n').trim();
  const instr = lines.slice(lines.findIndex((l) => l.startsWith('apiVersion:')), lines.findIndex((l) => l.startsWith('# 3.'))).join('\n').trim();
  s.check('snippet: secret command, Instrumentation and the annotation', secretCmd && instr.includes('kind: Instrumentation') && /inject-java: "nochaos"/.test(code));

  const k = kindCluster(s);
  // A local install's localhost URL, reached from the pods through a relay.
  writeFileSync(join(s.dir, 'instrumentation.yaml'), k.reach(instr));
  const cm = CFG.get('CERT_MANAGER_VERSION', 'v1.19.1');
  const c1 = trySh(CFG.kubectlBin, ['apply', '-f', `https://github.com/cert-manager/cert-manager/releases/download/${cm}/cert-manager.yaml`], { env: k.env, timeout: 300000 });
  s.check(`cert-manager ${cm} applied`, c1.ok, c1.out.slice(-200));
  const c2 = trySh(CFG.kubectlBin, ['-n', 'cert-manager', 'wait', '--for=condition=Available', 'deployment', '--all', '--timeout=300s'], { env: k.env, timeout: 320000 });
  s.check('cert-manager ready', c2.ok, c2.out.slice(-200));
  trySh(CFG.helm, ['repo', 'add', 'open-telemetry', 'https://open-telemetry.github.io/opentelemetry-helm-charts'], { env: k.env });
  trySh(CFG.helm, ['repo', 'update', 'open-telemetry'], { env: k.env, timeout: 120000 });
  const ver = CFG.get('HELM_OPERATOR_CHART', '') ? ['--version', CFG.get('HELM_OPERATOR_CHART')] : [];
  const op = trySh(CFG.helm, ['upgrade', '--install', 'otel-operator', 'open-telemetry/opentelemetry-operator', '-n', 'opentelemetry-operator-system', '--create-namespace',
    '--set', 'manager.collectorImage.repository=otel/opentelemetry-collector-k8s', '--set', 'admissionWebhooks.certManager.enabled=true', '--wait', '--timeout', '5m', ...ver], { env: k.env, timeout: 400000 });
  s.check('OpenTelemetry Operator installed', op.ok, op.out.slice(-300));

  const sec = trySh('bash', ['-c', secretCmd], { env: k.env });
  s.check('secret created with the page\'s command', sec.ok, sec.out.slice(0, 200));
  let ap = { ok: false };
  for (let i = 0; i < 10 && !ap.ok; i++) { ap = trySh(CFG.kubectlBin, ['apply', '-f', join(s.dir, 'instrumentation.yaml')], { env: k.env }); if (!ap.ok) await sleep(6000); } // webhook warming up
  s.check('Instrumentation applied as shown', ap.ok, ap.out.slice(0, 300));

  const run = CFG.runId;
  const apps = [[`op-node-${run}`, 'nodejs', 'node:22-slim', NODE], [`op-py-${run}`, 'python', 'python:3.12-slim', PY]];
  for (const [name, lang, image, cmd] of apps) {
    const r = trySh(CFG.kubectlBin, ['apply', '-f', '-'], { env: k.env, input: app(name, lang, image, cmd), stdio: ['pipe', 'pipe', 'pipe'] });
    s.check(`deploy ${lang} app annotated inject-${lang}`, r.ok, r.out.slice(0, 200));
  }
  for (const [name, lang] of apps) {
    const w = trySh(CFG.kubectlBin, ['rollout', 'status', `deployment/${name}`, '--timeout=300s'], { env: k.env, timeout: 320000 });
    const pod = trySh(CFG.kubectlBin, ['get', 'pods', '-l', `app=${name}`, '-o', 'jsonpath={.items[0].spec.initContainers[*].name}'], { env: k.env });
    s.check(`${lang}: running with the operator's init container`, w.ok && /opentelemetry-auto-instrumentation/.test(pod.out || ''), `${pod.out}`);
  }
  await sleep(45000);
  for (const [name, lang] of apps) {
    const logs = trySh(CFG.kubectlBin, ['logs', `deployment/${name}`, '--tail', '200'], { env: k.env });
    writeFileSync(join(s.dir, `${name}.log`), logs.out || '');
    const red = await until(async () => {
      const r = await c.get('/api/red/services?range=15m');
      const row = (r.json?.services || []).find((x) => x.service === name);
      return { done: row && row.rps * 900 >= 10, row };
    }, { timeout: 240000, every: 10000 });
    s.check(`${lang}: SERVER spans in APM (about 1/s)`, red.row && red.row.rps * 900 >= 10, `${((red.row?.rps || 0) * 900).toFixed(0)} calls`);
    const tr = await c.get(`/api/traces/search?service=${name}&range=15m&limit=5`);
    s.check(`${lang}: traces carry the k8s resource attributes`, (tr.json || []).length > 0, `${tr.json?.length} traces`);
    if ((tr.json || [])[0]) {
      const t = await c.get(`/api/traces/${tr.json[0].trace_id || tr.json[0].id}`);
      const tags = JSON.stringify(t.json?.trace?.processes || {});
      s.check(`${lang}: k8s.pod.name and k8s.namespace.name set by the operator`, tags.includes('k8s.pod.name') && tags.includes('k8s.namespace.name'), tags.slice(0, 200));
    }
  }
});
