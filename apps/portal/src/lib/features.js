import { extCorePaths, extRouteOf, routeOn } from './extensions.js';

// Optional product modules switched by feature flags (flagd, evaluated by the
// API for the session's account and returned in /api/me as `modules`).
// Core screens (overview, settings) have no module and always show.

/** Route prefixes owned by each module. */
export const MODULE_PATHS = {
  apm: ['/services', '/service-map', '/traces', '/errors', '/failure-patterns'],
  // Deployments (new versions and regression verdicts) is opt-in per account.
  deployments: ['/deployments'],
  infrastructure: ['/infrastructure'],
  logs: ['/logs', '/log-patterns'],
  metrics: ['/metrics'],
  events: ['/events'],
  alerts: ['/alerts', '/heartbeats', '/notifications'],
  slo: ['/slos'],
  rum: ['/rum', '/sessions'],
  // Playback lives inside /sessions/:id; the page itself belongs to rum and
  // shows the signals without the recording when replay is off.
  replay: [],
  schema: ['/schema'],
  synthetics: ['/probes', '/probe-modules'],
  llm: ['/llm', '/llm-runs', '/llm-prices'],
  // Modules of docs/gaps.md (2026-11-20), off unless a flag turns them on.
  templates: ['/dashboard-templates'],
  analytics: ['/funnels'],
  anomalies: ['/anomalies'],
  incidents: ['/incidents'],
  catalog: ['/catalog'],
  notebooks: ['/notebooks'],
  mcp: ['/ai'],
  flow: ['/flow'],
};

/**
 * Screens of no module: they show whatever the flags say. A route in App.jsx
 * is either in MODULE_PATHS (and wrapped in Gate) or here; features.test.js
 * fails on a route that is neither.
 */
export const CORE_PATHS = ['/', '/dashboards', '/dashboards/:id', '/setup', '/environments', '/api-keys', '/privacy', '/data-export', '/members', '/audit-log', '/config-as-code', '/appearance', '/security', ...extCorePaths()];

/** Modules that open a new way into the data: off unless a flag turns them on (like the API). */
export const OFF_BY_DEFAULT = new Set(['mcp', 'synthetics', 'llm', 'flow', 'deployments', 'templates', 'analytics', 'anomalies', 'incidents', 'catalog', 'notebooks']);

/** Whether a module is on. Missing state means on (flags fail open, like the API), except for OFF_BY_DEFAULT. */
export function moduleOn(me, module) {
  const on = me?.modules?.[module];
  return on === undefined ? !OFF_BY_DEFAULT.has(module) : on !== false;
}

/** The module that owns a portal path, or null for core screens. */
export function moduleOf(path) {
  for (const [module, prefixes] of Object.entries(MODULE_PATHS)) {
    if (prefixes.some((p) => path === p || path.startsWith(`${p}/`))) return module;
  }
  return null;
}

/** Whether the path (query and hash allowed) can be shown to this account. */
export function pathOn(me, path) {
  // A screen of an extension may be off for this account (lib/extensions.js).
  const ext = extRouteOf(path);
  if (ext && !routeOn(ext, me)) return false;
  const module = moduleOf(String(path ?? '').split(/[?#]/)[0]);
  return module === null || moduleOn(me, module);
}

/**
 * Sidebar sections without the items of switched-off modules; empty sections
 * go away. A section is any tuple whose last element is its item list.
 */
export function visibleNav(nav, me) {
  return nav
    .map((section) => [...section.slice(0, -1), section[section.length - 1].filter(([to]) => pathOn(me, to))])
    .filter((section) => section[section.length - 1].length > 0);
}
