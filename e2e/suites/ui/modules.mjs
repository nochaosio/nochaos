// Module independence in the portal: the browser's /api/me is rewritten so
// one module at a time is off (and then only one on), and every page left
// visible is opened. A page must not call an off module's API, link to an
// off module's pages, crash or log errors. The API side (404 on every route
// of an off module) is proven by the platform's Go tests
// (internal/api/auth_modules_matrix_test.go); this checks what users see.
//
//   node suites/ui/modules.mjs                                    # the account in OOP_LOGIN
//   OOP_URL=http://localhost:5173 UI_MODULES=apm,logs node suites/ui/modules.mjs
import { CFG, Suite, signIn, sleep } from '../../lib/oop.mjs';
import { browser, goto } from '../../lib/ui.mjs';
import { ROUTES, details } from './routes.mjs';

const API_OF = {
  apm: /^\/(api\/(red|traces|errors|servicemap|servicegraph|deployments|failure-patterns)\b|jaeger\/)/, infrastructure: /^\/api\/infra\//,
  logs: /^\/api\/(logs\/patterns|query\/logs|traces\/[^/]+\/logs|red\/services\/[^/]+\/logs)/, metrics: /^\/api\/(query\/metrics|traces\/[^/]+\/metrics)/,
  events: /^\/api\/events\b/, alerts: /^\/api\/(alerts|heartbeats|notification-channels)\b/, slo: /^\/api\/slos\b/,
  rum: /^\/api\/(rum\/|sessions)/, replay: /^\/api\/sessions\/[^/]+\/(events|chunks|share)/, schema: /^\/api\/schema\//,
  synthetics: /^\/api\/probe/, llm: /^\/api\/llm\//, mcp: /^\/api\/mcp\//,
};
const MODULES = Object.keys(API_OF);
const pathOf = (u) => new URL(u, CFG.url).pathname;
const moduleOfPath = (p) => Object.entries(ROUTES).find(([m, ps]) => m !== 'core' && ps.some((x) => p === x || p.startsWith(`${x}/`)))?.[0] || null;

await new Suite('ui-modules').run(async (s) => {
  const c = await signIn(s);
  const real = c.me.modules || {};
  const { page, state } = await browser(s, c);
  let override = {};
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    if (pathOf(req.url()) !== '/api/me') return req.continue();
    const r = await fetch(req.url(), { headers: { cookie: c.cookie() } });
    const me = await r.json();
    me.modules = { ...me.modules, ...override };
    req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(me) });
  });
  const calls = [];
  page.on('requestfinished', (req) => calls.push(pathOf(req.url())));

  // One page with a module set: what it calls and links to.
  const open = async (path, mods) => {
    calls.length = 0;
    state.errors.length = 0;
    state.failed.length = 0;
    await goto(page, CFG.url + path, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('#main[aria-busy="true"]'), { timeout: 30000 }).catch(() => {});
    await sleep(1500);
    const links = await page.evaluate(() => [...document.querySelectorAll('#main a[href^="/"], .waybar a[href^="/"], nav a[href^="/"]')].map((a) => new URL(a.href).pathname));
    const off = MODULES.filter((m) => mods[m] === false);
    const badCalls = calls.filter((p) => off.some((m) => API_OF[m].test(p)));
    const badLinks = links.filter((p) => off.includes(moduleOfPath(p)));
    const text = await page.evaluate(() => document.querySelector('#main')?.innerText || '');
    return { badCalls: [...new Set(badCalls)], badLinks: [...new Set(badLinks)], errors: [...state.errors], failed: state.failed.filter((f) => !/\/grafana\//.test(f)), text };
  };

  const detailPages = await details(c, (k) => real[k] !== false);
  const only = CFG.get('UI_MODULES', '').split(',').filter(Boolean);
  const targets = (only.length ? only : MODULES).filter((m) => real[m] !== false);

  // 1. One module off: every other visible page keeps working without it.
  for (const m of targets) {
    override = { [m]: false };
    const mods = { ...real, ...override };
    // List pages of the other modules, then their detail pages (where most
    // cross-module links live: a service's tabs, a trace's logs, an SLO's
    // service, an alert's probe, a session's replay).
    const pages = [
      ...Object.entries(ROUTES).filter(([k]) => k === 'core' || (k !== m && mods[k])).flatMap(([, ps]) => ps.slice(0, 2)),
      ...detailPages.filter((p) => moduleOfPath(p.split('?')[0]) !== m),
    ];
    let bad = [];
    for (const p of pages) {
      const r = await open(p, mods);
      if (r.badCalls.length || r.badLinks.length || r.errors.length || r.failed.length) bad.push(`${p}: ${[...r.badCalls, ...r.badLinks.map((l) => `link ${l}`), ...r.errors, ...r.failed].slice(0, 3).join(' ')}`);
    }
    s.check(`${m} off: ${pages.length} other pages never call ${m}, link to it or fail`, bad.length === 0, bad.slice(0, 4).join(' | '));
    const own = ROUTES[m]?.[0];
    if (own) {
      const r = await open(own, mods);
      s.check(`${m} off: ${own} shows the gate`, /not turned on/i.test(r.text) && r.badCalls.length === 0, r.badCalls.join(' ') || r.text.slice(0, 60).replace(/\s+/g, ' '));
    }
  }

  // 2. Only one module on: its pages (and the core ones) work alone.
  for (const m of targets) {
    if (!ROUTES[m]) continue;
    override = Object.fromEntries(MODULES.map((k) => [k, k === m || (m === 'rum' && k === 'replay')]));
    const mods = { ...real, ...override };
    let bad = [];
    for (const p of [...ROUTES[m], ...ROUTES.core.slice(0, 2)]) {
      const r = await open(p, mods);
      if (r.badCalls.length || r.badLinks.length || r.errors.length || r.failed.length || /not turned on/i.test(r.text) && ROUTES[m].includes(p)) {
        bad.push(`${p}: ${[...r.badCalls, ...r.badLinks.map((l) => `link ${l}`), ...r.errors, ...r.failed].slice(0, 3).join(' ') || 'gated'}`);
      }
    }
    s.check(`only ${m} on: its pages work alone`, bad.length === 0, bad.slice(0, 4).join(' | '));
  }
});
