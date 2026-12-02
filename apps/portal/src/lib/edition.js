// What the installation lets an organization use (docs/editions.md): the
// limits from /api/me "limits", zero meaning none. How they are worded can
// come from an extension (lib/extensions.js labels); the community edition
// words them plainly.
import { label } from './extensions.js';

/** A limit of the organization from /api/me "limits" (0 or missing: none). */
export function limitOf(me, key) {
  const v = me?.limits?.[key];
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Retention of a signal in days, 0 when the platform sets none. */
export function retentionDays(me, signal) {
  const v = me?.limits?.retention_days?.[signal];
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** "3 of 10" or "3" (no limit); an extension may word it otherwise. */
export function usedOf(me, used, key) {
  const max = limitOf(me, key);
  if (!max) return `${used}`;
  return label('usedOf', `${used} of ${max}`, me, used, max);
}

/** What the account runs on, for subtitles: "Community edition" by default. */
export function accountLabel(me) {
  return label('account', 'Community edition', me);
}

/** RUM entitlements: replay, recording caps (0: no cap). */
export function rumLimits(me) {
  const r = me?.limits?.rum ?? {};
  return { replay: !!r.replay, maxSessionBytes: r.max_session_bytes || 0, maxSessionHours: r.max_session_hours || 0 };
}
