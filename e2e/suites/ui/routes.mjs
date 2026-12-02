// Module routes of the portal, shared by test.mjs, responsive.mjs and
// modules.mjs, derived from lib/nav.json (the platform's nav.js and
// features.js, refreshed with node lib/nav-sync.mjs): every menu page grouped
// by the module that owns it ("core" has no flag), plus the routes outside the
// menu the suites also open.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../../lib/oop.mjs';

export const NAV = JSON.parse(readFileSync(join(ROOT, 'lib', 'nav.json'), 'utf8'));
const EXTRA = { alerts: ['/alerts/new'], slo: ['/slos/new'] };
export const moduleOf = (path) => Object.entries(NAV.modulePaths).find(([, ps]) => ps.some((p) => path === p || path.startsWith(`${p}/`)))?.[0] || null;
// Like the portal's moduleOn: a module missing from /api/me is on, except the off-by-default ones.
export const moduleOn = (me, m) => (me?.modules?.[m] === undefined ? !NAV.offByDefault.includes(m) : me.modules[m] !== false);
const PAGES = [...NAV.sections.flatMap((s) => s.items), ...NAV.settings.flatMap((g) => g.items)].map((i) => i.path);
export const ROUTES = {
  // Members only shows on plans with more than one seat (the demo has one).
  core: PAGES.filter((p) => moduleOf(p) === null && p !== '/members'),
  ...Object.fromEntries(Object.keys(NAV.modulePaths)
    .map((m) => [m, [...PAGES.filter((p) => moduleOf(p) === m), ...(EXTRA[m] || [])]])
    .filter(([, ps]) => ps.length)),
};
// API of each module, to prove an off module's page does not call it.
export const API_OF = {
  apm: /\/api\/(red|traces|errors|servicemap|servicegraph|deployments|failure-patterns)\b/, infrastructure: /\/api\/infra\//,
  logs: /\/api\/(logs\/patterns|query\/logs)/, metrics: /\/api\/query\/metrics/, events: /\/api\/events\b/, alerts: /\/api\/(alerts|heartbeats)\b/,
  slo: /\/api\/slos\b/, rum: /\/api\/(rum|sessions)\b/, schema: /\/api\/schema\//, synthetics: /\/api\/probe/, llm: /\/api\/llm\//, mcp: /\/api\/mcp\//,
  flow: /^\/flow\//,
};

// Detail pages of the modules that are on, found through the API.
export async function details(c, on) {
  const g = async (p) => ((await c.get(p)).json);
  const list = (x, ...keys) => (Array.isArray(x) ? x : keys.map((k) => x?.[k]).find(Array.isArray) || []);
  const out = [];
  if (on('apm')) {
    const svc = (await g('/api/red/services?range=1h'))?.services?.[0]?.service;
    if (svc) {
      const s = encodeURIComponent(svc);
      out.push(`/services/${s}`, `/services/${s}?tab=endpoints`, `/services/${s}?tab=traces`);
      if (on('logs')) out.push(`/services/${s}?tab=logs`);
      const tr = await g(`/api/traces/search?service=${s}&range=1h&limit=1`);
      if (tr?.[0]?.trace_id) out.push(`/traces/${tr[0].trace_id}`);
    }
    const e = list(await g('/api/errors?range=24h'), 'groups')[0];
    if (e) out.push(`/errors/${e.fingerprint}`);
    const d = list(await g('/api/deployments?range=24h'), 'deployments')[0];
    if (d) out.push(`/deployments/${d.id}`);
    const f = list(await g('/api/failure-patterns?range=24h'), 'patterns')[0];
    if (f) out.push(`/failure-patterns/${f.id}`);
  }
  if (on('logs')) {
    const p = list(await g('/api/logs/patterns?range=1h'), 'patterns')[0];
    if (p) out.push(`/log-patterns/${p.id}`);
  }
  if (on('slo')) {
    const s = list(await g('/api/slos'), 'slos')[0];
    if (s) out.push(`/slos/${s.id}`);
  }
  if (on('infrastructure')) {
    const h = list(await g('/api/infra/hosts?range=1h'), 'hosts')[0];
    if (h) out.push(`/infrastructure/hosts/${encodeURIComponent(h.host)}`);
  }
  if (on('alerts')) {
    const a = list(await g('/api/alerts'), 'alerts')[0];
    if (a) out.push(`/alerts/${a.id}`);
  }
  if (on('rum')) {
    const s = list(await g('/api/sessions?range=24h'), 'sessions')[0];
    if (s) out.push(`/sessions/${s.session_id}`);
  }
  if (on('synthetics')) {
    const p = list(await g('/api/probes'), 'probes')[0];
    if (p) out.push(`/probes/${p.id}`);
  }
  return out;
}
