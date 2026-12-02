// Module consistency: the portal's three views of the optional modules
// (features.js paths, nav.js menu, App.jsx routes) and the API's module list
// (apps/services/internal/features/features.go) must agree, and a page of
// one module may only link to another module through ModuleLink (or behind
// a module check). A new route or menu entry that is mapped to no module
// and not marked core fails here, in CI (Delivery runs vitest).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_PATHS, MODULE_PATHS, OFF_BY_DEFAULT, moduleOf, moduleOn, pathOn, visibleNav } from './features.js';
import { NAV, SETTINGS_NAV, flattenNav } from './nav.js';
import { KINDS, kindsFor } from './alerts.js';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(src, p), 'utf8');
const app = read('App.jsx');
const goFeatures = readFileSync(join(src, '../../services/internal/features/features.go'), 'utf8');

/** Routes inside the Shell: { path, gate, component } (redirects left out). */
function appRoutes() {
  const out = [];
  if (/<Route index element=\{<Overview \/>\} \/>/.test(app)) out.push({ path: '/', gate: null, component: 'Overview' });
  const re = /<Route path="([a-z0-9][a-z0-9:/-]*)" element=\{(?:<Gate me=\{me\} path="([^"]+)">)?<(\w+)/g;
  for (const m of app.matchAll(re)) {
    if (m[3] === 'Navigate') continue;
    out.push({ path: `/${m[1]}`, gate: m[2] || null, component: m[3] });
  }
  return out;
}

/** Page file of each lazily loaded screen: { Hosts: 'pages/Infrastructure.jsx' }. */
function componentFiles() {
  const out = {};
  for (const m of app.matchAll(/const (\w+) = (?:lazy|lazyPage)\(\(\) => import\('\.\/([^']+)'\)/g)) out[m[1]] = m[2];
  return out;
}

const routes = appRoutes();
const allPaths = [...new Set(routes.map((r) => r.path))];
const modules = Object.keys(MODULE_PATHS);
const sample = (p) => p.replace(/:[a-z]+/g, 'x1');

describe('modules: API and portal agree', () => {
  it('has the same modules as features.go, in the same order', () => {
    const consts = Object.fromEntries([...goFeatures.matchAll(/^\s*(\w+)\s+Module = "([a-z]+)"/gm)].map((m) => [m[1], m[2]]));
    const all = goFeatures.match(/var All = \[\]Module\{([^}]*)\}/)[1].split(',').map((s) => consts[s.trim()]);
    expect(all.length).toBeGreaterThan(10);
    expect([...modules].sort()).toEqual([...all].sort());
  });

  it('fails closed for the same modules as the API', () => {
    const consts = Object.fromEntries([...goFeatures.matchAll(/^\s*(\w+)\s+Module = "([a-z]+)"/gm)].map((m) => [m[1], m[2]]));
    const off = goFeatures.match(/var offByDefault = map\[Module\]bool\{([^}]*)\}/)[1]
      .split(',').map((s) => s.split(':')[0].trim()).filter(Boolean).map((k) => consts[k]);
    expect([...OFF_BY_DEFAULT].sort()).toEqual(off.sort());
  });
});

describe('modules: routes, menu and paths agree', () => {
  it('finds the routes of App.jsx', () => {
    expect(routes.length).toBeGreaterThan(40);
  });

  it('gates every module route with its own path and leaves core routes ungated', () => {
    for (const r of routes) {
      const owner = moduleOf(sample(r.path));
      if (owner) {
        expect(r.gate, `${r.path} belongs to ${owner}: wrap it in <Gate path="${r.path}">`).toBe(r.path);
      } else {
        expect(CORE_PATHS, `${r.path} is in no module: map it in MODULE_PATHS (features.js) or add it to CORE_PATHS`).toContain(r.path);
        expect(r.gate, `${r.path} is core: no Gate`).toBeNull();
      }
    }
  });

  it('has a route for every core path and every module path prefix', () => {
    for (const p of CORE_PATHS) expect(allPaths, `core path ${p} has no route`).toContain(p);
    for (const [m, prefixes] of Object.entries(MODULE_PATHS)) {
      for (const p of prefixes) {
        expect(allPaths.some((r) => r === p || r.startsWith(`${p}/`)), `${m}: ${p} has no route in App.jsx`).toBe(true);
      }
    }
  });

  it('has a route for every menu entry, and core entries are core paths', () => {
    for (const { path } of flattenNav()) {
      expect(allPaths, `menu entry ${path} has no route`).toContain(path);
      if (!moduleOf(path)) expect(CORE_PATHS).toContain(path);
    }
  });

  it('puts every module but replay (playback inside a rum page) in the menu', () => {
    const inMenu = new Set(flattenNav().map((p) => moduleOf(p.path)).filter(Boolean));
    for (const m of modules) {
      if (m === 'replay') continue;
      expect(inMenu.has(m), `${m} has no menu entry`).toBe(true);
    }
  });

  it('with one module on, shows only its menu entries next to the core ones', () => {
    for (const only of modules) {
      const me = { modules: Object.fromEntries(modules.map((m) => [m, m === only])) };
      const shown = visibleNav([...NAV, ...SETTINGS_NAV.map(([t, items]) => ['settings', t, items])], me).flatMap((s) => s[s.length - 1].map(([p]) => p));
      for (const p of shown) expect([null, only]).toContain(moduleOf(p));
      for (const r of routes) {
        const owner = moduleOf(sample(r.path));
        expect(pathOn(me, sample(r.path)), `only ${only} on: ${r.path}`).toBe(owner === null || owner === only);
      }
    }
  });

  it('with everything off, keeps every core page and nothing else', () => {
    const me = { modules: Object.fromEntries(modules.map((m) => [m, false])) };
    for (const r of routes) expect(pathOn(me, sample(r.path))).toBe(!moduleOf(sample(r.path)));
    for (const m of modules) expect(moduleOn(me, m)).toBe(false);
  });

  it('ignores query and hash when gating a path', () => {
    const me = { modules: { logs: false } };
    expect(pathOn(me, '/logs?q=trace_id:x')).toBe(false);
    expect(pathOn(me, '/services/a?tab=logs')).toBe(true);
    expect(pathOn(me, '/#x')).toBe(true);
  });
});

describe('modules: alert kinds follow their module', () => {
  it('offers only the kinds whose module is on, and keeps the edited one', () => {
    const me = { modules: Object.fromEntries(modules.map((m) => [m, false])) };
    expect(kindsFor(me).map((k) => k.id)).toEqual(['heartbeat']);
    expect(kindsFor(me, 'logs').map((k) => k.id)).toEqual(['logs', 'heartbeat']);
    expect(kindsFor({ modules: { ...me.modules, llm: true } }).map((k) => k.id)).toEqual(['heartbeat', 'llm']);
    for (const k of KINDS) if (k.module) expect(modules).toContain(k.module);
  });
});

// Pages of one module that link to another module's pages with a plain
// <Link> or navigate() break when that module is off (a dead link to the
// "not turned on" page). ModuleLink hides or flattens such links.
describe('modules: cross-module links are gated', () => {
  const files = componentFiles();
  const fileModules = {};
  for (const r of routes) {
    const f = files[r.component];
    if (!f) continue;
    (fileModules[f] ||= new Set()).add(moduleOf(sample(r.path)));
  }
  const literal = /[`'"](\/[a-z][a-z0-9-]*)/;
  // A line marked "module-checked" links only after its own module check.
  const plainLinks = (all) => {
    const text = all.split('\n').filter((l) => !l.includes('module-checked')).join('\n');
    const out = [];
    for (const m of text.matchAll(/<Link\b/g)) {
      const tag = text.slice(m.index, m.index + 400);
      const to = tag.indexOf(' to=');
      if (to < 0) continue;
      const hit = tag.slice(to, to + 160).match(literal);
      if (hit) out.push(hit[1]);
    }
    for (const m of text.matchAll(/navigate\((?:link\()?([`'"]\/[a-z][a-z0-9-]*)/g)) out.push(m[1].slice(1));
    return out;
  };

  it('maps pages to modules', () => {
    expect(fileModules['pages/TraceDetail.jsx']).toEqual(new Set(['apm']));
    expect(fileModules['pages/LlmRuns.jsx']).toEqual(new Set(['llm']));
  });

  it('never links a single-module page to another module with a plain Link', () => {
    const bad = [];
    for (const [file, mods] of Object.entries(fileModules)) {
      if (mods.size !== 1) continue;
      const [own] = mods;
      if (own === null) continue;
      for (const p of plainLinks(read(file))) {
        const target = moduleOf(p);
        if (target !== null && target !== own) bad.push(`${file} (${own}) -> ${p} (${target})`);
      }
    }
    expect(bad, 'plain Link across modules: use ModuleLink').toEqual([]);
  });

  it('never links a shared component to a module page with a plain Link', () => {
    // Shell shows its alert links only while alerts are on (moduleOn).
    const allowed = new Set(['Shell.jsx', 'CommandPalette.jsx']);
    const bad = [];
    for (const f of readdirSync(join(src, 'components')).filter((n) => n.endsWith('.jsx') && !allowed.has(n))) {
      for (const p of plainLinks(read(`components/${f}`))) if (moduleOf(p)) bad.push(`components/${f} -> ${p}`);
    }
    expect(bad, 'plain Link to a module page in a shared component: use ModuleLink').toEqual([]);
  });
});
