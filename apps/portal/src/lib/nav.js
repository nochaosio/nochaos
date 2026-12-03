// Information architecture of the portal: the product areas in the sidebar
// and the settings area with its own secondary navigation. Icons are attached
// by the Shell so this module stays free of React and easy to test.
// Extensions (lib/extensions.js) add sections, settings groups and items.
import { extNav, extSettingsNav, extWorkspaces } from './extensions.js';

/** base with the extension's entries: same id (or group) appends items, a new one is added at the end. */
export function mergeNav(base, extra) {
  const out = base.map((s) => [...s.slice(0, -1), [...s[s.length - 1]]]);
  for (const s of extra) {
    if (!Array.isArray(s) || s.length < 2) continue;
    const hit = out.find((o) => o[0] === s[0]);
    if (hit) hit[hit.length - 1].push(...s[s.length - 1]);
    else out.push([...s.slice(0, -1), [...s[s.length - 1]]]);
  }
  return out;
}

/**
 * Product sections: [id, label, items], items are [path, label, iconKey].
 * Grouped by the question a person comes with (how are we doing, what is
 * broken, why is it slow, what does the data say), the way Datadog, New Relic
 * and Grafana group theirs: Respond for on-call, Explore for the raw signals.
 */
const BASE_NAV = [
  ['home', 'Home', [['/', 'Overview', 'overview']]],
  // Everything on-call opens first: what fires, what is open, what is odd.
  ['respond', 'Respond', [['/alerts', 'Alerts', 'alerts'], ['/incidents', 'Incidents', 'incidents'], ['/anomalies', 'Anomalies', 'anomalies']]],
  ['apm', 'APM', [
    ['/services', 'Services', 'services'],
    ['/service-map', 'Service map', 'map'],
    ['/traces', 'Traces', 'traces'],
    ['/errors', 'Errors', 'errors'],
    ['/deployments', 'Deployments', 'deployments'],
    ['/failure-patterns', 'Failure patterns', 'patterns'],
    ['/catalog', 'Service catalog', 'catalog'],
  ]],
  ['infrastructure', 'Infrastructure', [['/infrastructure/hosts', 'Hosts', 'hosts'], ['/infrastructure/kubernetes', 'Kubernetes', 'kubernetes']]],
  // The raw signals, one explorer each: logs, metrics and business events.
  ['explore', 'Explore', [
    ['/logs', 'Logs', 'logs'],
    ['/log-patterns', 'Log patterns', 'logPatterns'],
    ['/metrics', 'Metrics', 'metrics'],
    ['/events', 'Events', 'events'],
    ['/funnels', 'Funnels', 'funnels'],
    // The pipeline debugger: a lab over every signal, at the end of Explore.
    ['/flow', 'Telemetry flow', 'flow'],
  ]],
  ['dashboards', 'Dashboards', [['/dashboards', 'Dashboards', 'dashboards'], ['/dashboard-templates', 'Templates', 'templates'], ['/notebooks', 'Notebooks', 'notebooks']]],
  // Promises kept over time: objectives, URLs checked from outside, jobs checking in.
  ['reliability', 'Reliability', [['/slos', 'SLOs', 'slos'], ['/probes', 'Synthetic probes', 'probes'], ['/heartbeats', 'Heartbeats', 'heartbeat'], ['/probe-modules', 'Probe modules', 'probeModules']]],
  ['frontend', 'Frontend', [['/rum', 'Web vitals', 'vitals'], ['/sessions', 'Session replay', 'sessions']]],
  ['ai', 'AI observability', [['/llm', 'LLM overview', 'llm'], ['/llm-runs', 'Agent runs', 'agentRuns'], ['/llm-prices', 'Prices and budget', 'llmPrices']]],
];
export const NAV = mergeNav(BASE_NAV, extNav);

/** Settings pages, shown in the settings area's own navigation. */
const BASE_SETTINGS_NAV = [
  ['Organization', [['/setup', 'Get started', 'setup'], ['/environments', 'Environments', 'environments'], ['/api-keys', 'API keys', 'apiKeys'], ['/notifications', 'Notifications', 'notifications'], ['/ai', 'AI / MCP', 'ai'], ['/members', 'Members', 'members'], ['/audit-log', 'Audit log', 'audit'], ['/config-as-code', 'Configuration as code', 'code']]],
  // What changed in the data and what is kept of it.
  ['Data', [['/privacy', 'Data privacy', 'privacy'], ['/data-export', 'Data export', 'dataExport'], ['/schema', 'Schema changes', 'schema']]],
  ['Preferences', [['/appearance', 'Appearance', 'appearance'], ['/security', 'Security', 'security']]],
];
export const SETTINGS_NAV = mergeNav(BASE_SETTINGS_NAV, extSettingsNav);

/**
 * Workspaces (the Hyprland metaphor): one per product section, numbered in
 * NAV order, with a short label and the icon shown in the top bar.
 */
export const WORKSPACES = {
  home: { short: 'Home', icon: 'overview' },
  respond: { short: 'Respond', icon: 'alerts' },
  apm: { short: 'APM', icon: 'services' },
  infrastructure: { short: 'Infra', icon: 'hosts' },
  explore: { short: 'Explore', icon: 'logs' },
  dashboards: { short: 'Dashboards', icon: 'dashboards' },
  reliability: { short: 'Reliability', icon: 'slos' },
  frontend: { short: 'Frontend', icon: 'vitals' },
  ai: { short: 'AI', icon: 'llm' },
  ...extWorkspaces,
};

/** Whether a nav path is the current page or one of its children. */
export function isActive(path, pathname) {
  if (path === '/') return pathname === '/';
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Id of the sidebar section holding the current page, or null. */
export function activeSection(nav, pathname) {
  for (const [id, , items] of nav) {
    if (items.some(([to]) => isActive(to, pathname))) return id;
  }
  return null;
}

/** Whether the path belongs to the settings area. */
export function isSettingsPath(pathname) {
  return SETTINGS_NAV.some(([, items]) => items.some(([to]) => isActive(to, pathname)));
}

/**
 * Every page as a flat list for search: { path, label, section, icon }.
 * `allow(path)` filters out pages the account cannot open.
 */
export function flattenNav(allow = () => true) {
  const out = [];
  for (const [, section, items] of NAV) {
    for (const [path, label, icon] of items) if (allow(path)) out.push({ path, label, section, icon });
  }
  for (const [, items] of SETTINGS_NAV) {
    for (const [path, label, icon] of items) if (allow(path)) out.push({ path, label, section: 'Settings', icon });
  }
  return out;
}

/**
 * Path-style breadcrumb label ("Service map" -> "service-map"), the way a
 * shell prompt shows a directory. Ids and names with symbols stay as they are.
 */
export function pathLabel(label) {
  const s = String(label ?? '');
  return /^[A-Za-z][A-Za-z &]*$/.test(s) ? s.toLowerCase().replace(/\s*&\s*/g, '-and-').replace(/\s+/g, '-') : s;
}
