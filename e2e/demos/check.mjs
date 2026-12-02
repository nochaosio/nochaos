// Checks one demo in the portal: RED services of its environment, distributed traces
// of an entry service, log patterns, and (k8s=) the cluster's nodes and pods; then
// screenshots of the matching pages. Writes results/demos/<label>/ (result.json + PNGs).
//   node demos/check.mjs <label> env=<env> svc=<service> [k8s=<cluster>] [host=1]
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Suite, CFG, ROOT } from '../lib/oop.mjs';
import { browser } from '../lib/ui.mjs';
import { login as loginAs } from '../lib/oop.mjs';
const login = (acc) => loginAs(acc.username, acc.password);
import { loadAccount } from './account.mjs';

const [label, ...kv] = process.argv.slice(2);
const o = Object.fromEntries(kv.map((x) => x.split('=')));
const out = join(ROOT, 'results', 'demos', label);
mkdirSync(out, { recursive: true });
const acc = loadAccount();
const res = { env: o.env, at: new Date().toISOString(), checks: [] };
await new Suite(`demos/${label}`).run(async (s) => {
  const c = await login(acc);
  const q = `range=15m&env=${o.env}`;
  const red = (await c.get(`/api/red/services?${q}`)).json?.services || [];
  s.check(`RED: services in ${o.env}`, red.length > 0, red.map((r) => r.service).join(' '));
  res.red = red.map((r) => ({ service: r.service, rps: +r.rps.toFixed(2), error_rate: +(r.error_rate * 100).toFixed(2), p95_ms: +r.p95_ms.toFixed(1) }));
  const tr = (await c.get(`/api/traces/search?service=${o.svc}&${q}&limit=50`)).json || [];
  const multi = tr.filter((t) => Object.keys(t.services || {}).length > 1);
  s.check(`traces: ${o.svc} has traces crossing services`, multi.length > 0, `${tr.length} traces, ${multi.length} distributed, max ${Math.max(0, ...tr.map((t) => t.spans))} spans`);
  res.traces = { found: tr.length, distributed: multi.length, maxSpans: Math.max(0, ...tr.map((t) => t.spans)) };
  const lp = (await c.get(`/api/logs/patterns?${q}`)).json; const pats = Array.isArray(lp) ? lp : lp?.patterns || [];
  s.check(`logs: patterns in ${o.env}`, pats.length > 0, `${pats.length} patterns, services ${[...new Set(pats.map((p) => p.service))].slice(0, 8).join(' ')}`);
  res.logs = { patterns: pats.length, services: [...new Set(pats.map((p) => p.service))] };
  if (o.k8s) {
    const k = (await c.get(`/api/infra/kubernetes?range=15m&cluster=${o.k8s}`)).json || {};
    s.check(`k8s: cluster ${o.k8s} nodes ready with CPU/memory`, (k.nodes || []).some((n) => n.ready && n.cpu > 0 && n.mem_used > 0), `${(k.nodes || []).length} nodes, ${(k.pods || []).length} pods`);
    res.k8s = { nodes: (k.nodes || []).length, pods: (k.pods || []).length, running: (k.pods || []).filter((p) => p.phase === 'Running').length };
  }
  const { page } = await browser(s, c);
  const pages = [['services', `/services?env=${o.env}`], ['service-map', `/service-map?env=${o.env}`], ['traces', `/traces?env=${o.env}&service=${o.svc}`], ['logs', `/logs?env=${o.env}`], ['errors', `/errors?env=${o.env}`]];
  if (o.k8s) pages.push(['kubernetes', `/infrastructure/kubernetes?cluster=${o.k8s}`]);
  if (o.host) pages.push(['hosts', '/infrastructure/hosts']);
  res.shots = [];
  for (const [name, path] of pages) {
    await page.goto(CFG.url + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 3500));
    const f = `${out}/${name}.png`; await page.screenshot({ path: f }); res.shots.push(f);
  }
  res.checks = s.results;
  writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 2)); // run() exits when done
});
