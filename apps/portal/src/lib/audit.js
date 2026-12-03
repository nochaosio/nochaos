// Account audit log (docs/audit.md): labels for actions and the filter
// query shared by the table and the CSV export. Free of React so it is
// easy to test. Extensions add their own actions and filters
// (lib/extensions.js auditLabels, auditFilters).
import { extAuditFilters, extAuditLabels } from './extensions.js';

/** Action domains for the filter, [value, label]. A domain matches all its actions. */
export const ACTION_FILTERS = [
  ['', 'All actions'],
  ['auth', 'Sign-in and passwords'],
  ['member', 'Members and invitations'],
  ['api_key', 'API keys'],
  ['mcp_key', 'MCP keys'],
  ['environment', 'Environments'],
  ['privacy', 'Data privacy'],
  ['data_export', 'Data export'],
  ['alert_rule', 'Alert rules'],
  ['notification_channel', 'Notification channels'],
  ['dashboard', 'Dashboards'],
  ['config', 'Configuration as code'],
  ['module', 'Modules'],
  ['account', 'Account'],
  ...extAuditFilters,
];

const LABELS = {
  'auth.login': 'Signed in',
  'auth.login_failure': 'Failed sign-in',
  'auth.password_change': 'Changed the password',
  'member.invite': 'Invited a member',
  'member.invite_revoke': 'Revoked an invitation',
  'member.join': 'Joined the account',
  'member.role_change': 'Changed a role',
  'member.remove': 'Removed a member',
  'member.leave': 'Left the account',
  'api_key.create': 'Created an API key',
  'api_key.revoke': 'Revoked an API key',
  'mcp_key.create': 'Created an MCP key',
  'mcp_key.revoke': 'Revoked an MCP key',
  'environment.create': 'Created an environment',
  'environment.delete': 'Deleted an environment',
  'privacy.policy_update': 'Changed the privacy rules',
  'privacy.erasure_request': 'Requested an erasure',
  'data_export.update': 'Changed the data export destination',
  'data_export.delete': 'Removed the data export destination',
  'alert_rule.create': 'Created an alert rule',
  'alert_rule.update': 'Changed an alert rule',
  'alert_rule.delete': 'Deleted an alert rule',
  'notification_channel.create': 'Created a notification channel',
  'notification_channel.update': 'Changed a notification channel',
  'notification_channel.delete': 'Deleted a notification channel',
  'dashboard.delete': 'Deleted a dashboard',
  'config.apply': 'Applied configuration as code',
  'module.optin': 'Module turned on or off by support',
  'account.events_set': 'Turned events on or off',
  'account.delete_request': 'Requested account deletion',
};

/** Readable label of an action; unknown actions show as they are. */
export function actionLabel(action) {
  return LABELS[action] || extAuditLabels[action] || action;
}

/** Badge class for the actor kind. */
export function actorBadge(kind) {
  return { user: '', api_key: 'info', system: 'ok', support: 'warn' }[kind] ?? '';
}

/** Who did it, for the table: the email, or the kind for platform actors. */
export function actorName(e) {
  if (e.actor_email) return e.actor_email;
  return { system: 'nochaos', support: 'nochaos support', api_key: 'API key' }[e.actor_kind] || 'unknown';
}

/** Whether the action is a security warning worth highlighting. */
export function isWarning(action) {
  return action === 'auth.login_failure' || action === 'account.delete_request' || action.endsWith('.revoke') || action === 'member.remove';
}

/**
 * Query of the filter: dates as YYYY-MM-DD (to includes that day), empty
 * values dropped. The same object feeds the list and the export.
 */
export function auditQuery({ from, to, actor, action } = {}, cursor) {
  const q = {};
  if (from) q.from = from;
  if (to) q.to = to;
  if (actor && actor.trim()) q.actor = actor.trim();
  if (action) q.action = action;
  if (cursor) q.cursor = cursor;
  return q;
}

/** Short text of the details for the table cell, keys in order. */
export function detailsText(details) {
  if (!details || typeof details !== 'object') return '';
  return Object.entries(details)
    .filter(([, v]) => v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? (Array.isArray(v) ? v.join(', ') : JSON.stringify(v)) : String(v)}`)
    .join('; ');
}
