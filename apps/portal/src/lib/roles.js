// Role checks mirroring the API (services/internal/api/roles.go). The API
// stays the authority; the portal only hides what would be refused.
import { accountReadOnly } from './extensions.js';

const RANK = { viewer: 1, member: 2, admin: 3, owner: 4 };

export const ROLES = [
  ['admin', 'Admin', 'Everything except ending the account: API keys, environments, data privacy and members.'],
  ['member', 'Member', 'Reads everything and manages alerts.'],
  ['viewer', 'Viewer', 'Read-only access.'],
];

/** Effective role: a read-only account (lib/extensions.js readOnly) is always a viewer. */
export function roleOf(me) {
  if (!me) return 'viewer';
  return accountReadOnly(me) ? 'viewer' : me.role || 'viewer';
}

export function can(me, need) {
  return (RANK[roleOf(me)] || 0) >= (RANK[need] || Infinity);
}

/** Why a control is disabled, for tooltips and hints. */
export function readOnlyReason(me, need) {
  if (can(me, need)) return null;
  const ro = accountReadOnly(me);
  if (ro) return ro;
  return `Your role (${roleOf(me)}) cannot change this. Ask an admin of the account.`;
}

/** Pages only owners and admins open (the API answers 403 to the others). */
export const ADMIN_PATHS = ['/audit-log'];

/** Whether the account's role may open a portal page. */
export function pathAllowed(me, path) {
  return !ADMIN_PATHS.includes(path) || can(me, 'admin');
}
