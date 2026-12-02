// Access profiles (Members): labels and summaries. Pure, tested.

export const FEATURE_LABEL = {
  apm: 'APM', infrastructure: 'Infrastructure', logs: 'Logs', metrics: 'Metrics',
  events: 'Events', alerts: 'Alerts', slo: 'SLOs', rum: 'Web vitals', replay: 'Session replay',
  schema: 'Schema changes', synthetics: 'Synthetics', llm: 'AI observability', templates: 'Templates',
  analytics: 'Funnels', anomalies: 'Anomalies', incidents: 'Incidents', catalog: 'Service catalog',
  notebooks: 'Notebooks', mcp: 'MCP server', flow: 'Telemetry flow', deployments: 'Deployments',
};

/** What each feature covers (tooltip of the profile editor). */
export const FEATURE_HINT = {
  apm: 'Services, service map, traces, errors, failure patterns', metrics: 'Metrics explorer and dashboards', alerts: 'Alert rules and heartbeats',
  rum: 'Web vitals and sessions', analytics: 'Funnels and event analytics', synthetics: 'Synthetic probes and probe modules', llm: 'LLM costs, runs and prices',
};

export const LEVELS = [['role', 'Role'], ['none', 'None'], ['read', 'Read'], ['write', 'Write']];

/** One line: what a profile hides and what it makes read-only. */
export function permissionSummary(perms = {}) {
  const by = (lvl) => Object.entries(perms || {}).filter(([, v]) => v === lvl).map(([k]) => k).sort();
  const none = by('none');
  const read = by('read');
  const write = by('write');
  const parts = [];
  if (none.length) parts.push(`no access: ${none.join(', ')}`);
  if (read.length) parts.push(`read only: ${read.join(', ')}`);
  if (write.length) parts.push(`write: ${write.join(', ')}`);
  return parts.length ? parts.join('; ') : 'everything the role allows';
}

/** The access level of the module a path belongs to, for this member. */
export function accessFor(me, module) {
  return me?.access_profile?.permissions?.[module] || 'role';
}
