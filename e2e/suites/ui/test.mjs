import { CFG, Suite, signIn, sleep } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';
import { NAV, moduleOf, moduleOn } from './routes.mjs';

// The portal's menu comes from lib/nav.json, a copy of the platform's
// apps/portal/src/lib/nav.js and features.js (node lib/nav-sync.mjs refreshes
// it): nine product sections in the top bar (by their short label) plus
// settings, each with its pages as tabs. Routes outside the menu that the
// suite also opens are listed here.
const EXTRA = { home: ['/alerts/new'], reliability: ['/slos/new'] };
// The pages this account sees, per workspace short label (settings last).
// Members shows unless the install limits the organization to one user (Shell.jsx).
// Admin-only pages (portal lib/roles.js ADMIN_PATHS); a read-only user is a viewer.
const isAdmin = (me) => !me.user?.read_only && ['admin', 'owner'].includes(me.role);
function menuFor(me) {
  const show = (p) => { const m = moduleOf(p); return (m === null || moduleOn(me, m)) && (p !== '/members' || (me.limits?.max_members === 0 || me.limits?.max_members > 1)) && (p !== '/audit-log' || isAdmin(me)); };
  const out = {};
  for (const sec of NAV.sections) {
    const pages = sec.items.map((i) => i.path).filter(show);
    if (pages.length) out[sec.short] = [...pages, ...(EXTRA[sec.id] || []).filter(show)];
  }
  out.settings = NAV.settings.flatMap((g) => g.items.map((i) => i.path)).filter(show);
  return out;
}
const GRAFANA = [/403 GET \/grafana\/api\/(teams|search|user|org)/];

async function details(c) {
  const g = async (p) => (await c.get(p)).json;
  const first = (x, k) => (Array.isArray(x) ? x : x?.groups || x?.deployments || x?.patterns || x?.hosts || x?.sessions || [])[0]?.[k];
  const [svc, errs, deps, fps, lps, slos, hosts, alerts, sess, traces] = await Promise.all([
    g('/api/red/services?range=1h'), g('/api/errors?range=24h'), g('/api/deployments?range=24h'), g('/api/failure-patterns?range=24h'),
    g('/api/logs/patterns?range=1h'), g('/api/slos'), g('/api/infra/hosts?range=1h'), g('/api/alerts'), g('/api/sessions?range=24h'), null,
  ]);
  const service = svc?.services?.[0]?.service;
  const tr = service ? await g(`/api/traces/search?service=${encodeURIComponent(service)}&range=1h&limit=1`) : null;
  return [
    service && `/services/${encodeURIComponent(service)}`, service && `/services/${encodeURIComponent(service)}?tab=endpoints`,
    tr?.[0]?.trace_id && `/traces/${tr[0].trace_id}`,
    first(errs, 'fingerprint') && `/errors/${first(errs, 'fingerprint')}`, first(deps, 'id') && `/deployments/${first(deps, 'id')}`,
    first(fps, 'id') && `/failure-patterns/${first(fps, 'id')}`, first(lps, 'id') && `/log-patterns/${first(lps, 'id')}`,
    first(slos, 'id') && `/slos/${first(slos, 'id')}`, first(hosts, 'host') && `/infrastructure/hosts/${encodeURIComponent(first(hosts, 'host'))}`,
    first(alerts, 'id') && `/alerts/${first(alerts, 'id')}`, first(sess, 'session_id') && `/sessions/${first(sess, 'session_id')}`,
  ].filter(Boolean);
}

await new Suite('ui').run(async (s) => {
  for (const mode of ['login']) {
    const c = await signIn(s, mode);
    const { page, visit } = await browser(s, c);
    const tag = '';
    // The menu: each workspace link lands on its first page, each tab on its page.
    // The suite reads the top bar; the default skin may start with the sidebar.
    await page.goto(CFG.url + '/', { waitUntil: 'networkidle2' });
    await page.evaluate(() => localStorage.setItem('oop-ui:nav-layout', '"top"'));
    await page.goto(CFG.url + '/', { waitUntil: 'networkidle2' });
    const ws = await page.evaluate(() => [...document.querySelectorAll('nav.workspaces a.ws')].map((a) => [a.textContent.trim().toLowerCase(), new URL(a.href).pathname]));
    // A section whose modules are all off for the account is not in the menu
    // by design; neither is a page of a switched-off module.
    const MENU = menuFor(c.me);
    const expected = Object.keys(MENU);
    s.check(`menu has every workspace${tag}`, expected.length === ws.length && expected.every((w, i) => ws[i]?.[0].includes(w.toLowerCase())), `${ws.map(([t]) => t).join(' ')} (expected: ${expected.join(' ')})`);
    for (const [w, pages] of Object.entries(MENU)) {
      const link = ws.find(([t]) => t.includes(w));
      if (!link) continue;
      s.check(`menu ${w}: lands on its first page${tag}`, link[1] === pages[0], `${link[1]} vs ${pages[0]}`);
      await page.goto(CFG.url + link[1], { waitUntil: 'networkidle2' });
      await sleep(800);
      const tabs = await page.evaluate(() => [...document.querySelectorAll('nav.gb-tabs a')].map((a) => new URL(a.href).pathname));
      const want = pages.filter((p) => !/\/new$/.test(p));
      s.check(`menu ${w}: sub-items${tag}`, want.length === tabs.length && want.every((p) => tabs.includes(p)), `${tabs.join(' ')} (expected: ${want.join(' ')})`);
    }
    for (const p of [...Object.values(MENU).flat(), ...(await details(c))]) {
      await visit(p, { label: `${p}${tag}`, allowFailed: GRAFANA, allowErrors: [/status of 403/], shot: mode === 'login' && Object.values(MENU).some((x) => x[0] === p) });
    }
    if (mode === 'login') {
      for (const theme of CFG.get('UI_THEMES', 'kanagawa,catppuccin-latte').split(',').filter(Boolean)) {
        await page.evaluate((t) => { try { localStorage.setItem('oop-omarchy-theme', t); localStorage.removeItem('oop-omarchy-vars'); } catch { /* */ } }, theme);
        await visit('/services', { label: `/services theme ${theme}`, shot: true });
        const applied = await page.evaluate(() => document.documentElement.dataset.omarchy);
        s.check(`theme ${theme} applied`, applied === theme, applied);
      }
    }
  }
  if (CFG.get('UI_PHONE', '1') === '1') {
    const c = await signIn(s, 'login');
    const { page, visit } = await browser(s, c, { viewport: { width: 390, height: 844, isMobile: true, hasTouch: true } });
    for (const p of Object.values(menuFor(c.me)).flat()) {
      const r = await visit(p, { label: `${p} [phone]`, allowFailed: GRAFANA, allowErrors: [/status of 403/], shot: p === '/' });
      if (!r) continue;
      // The portal scrolls inside #main, so the document alone never overflows.
      const over = await page.evaluate(() => {
        const main = document.querySelector('#main');
        return Math.max(document.documentElement.scrollWidth - window.innerWidth, main ? main.scrollWidth - main.clientWidth : 0);
      });
      s.check(`${p} [phone]: no horizontal scroll`, over <= 1, `${over}px`);
    }
  }
});
