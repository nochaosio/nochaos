import { describe, expect, it } from 'vitest';
import { ACTION_FILTERS, actionLabel, actorName, auditQuery, detailsText, isWarning } from './audit.js';
import { ADMIN_PATHS, pathAllowed } from './roles.js';
import { SETTINGS_NAV, flattenNav } from './nav.js';
import { CORE_PATHS } from './features.js';

describe('audit log', () => {
  it('labels known actions and keeps unknown ones', () => {
    expect(actionLabel('api_key.create')).toBe('Created an API key');
    expect(actionLabel('something.new')).toBe('something.new');
  });

  it('names platform actors', () => {
    expect(actorName({ actor_email: 'ana@example.com', actor_kind: 'user' })).toBe('ana@example.com');
    expect(actorName({ actor_email: '', actor_kind: 'system' })).toBe('nochaos');
    expect(actorName({ actor_email: '', actor_kind: 'support' })).toBe('nochaos support');
  });

  it('builds the filter query without empty values', () => {
    expect(auditQuery({ from: '2026-11-01', to: '', actor: '  ana ', action: 'api_key' }, 'c1'))
      .toEqual({ from: '2026-11-01', actor: 'ana', action: 'api_key', cursor: 'c1' });
    expect(auditQuery({})).toEqual({});
  });

  it('summarizes details', () => {
    expect(detailsText({ from: 'viewer', to: 'member' })).toBe('from: viewer; to: member');
    expect(detailsText({ rules_added: ['card'], rules_removed: [], rules: 2 })).toBe('rules added: card; rules: 2');
    expect(detailsText(null)).toBe('');
  });

  it('flags security warnings', () => {
    expect(isWarning('auth.login_failure')).toBe(true);
    expect(isWarning('api_key.revoke')).toBe(true);
    expect(isWarning('api_key.create')).toBe(false);
  });

  it('has a filter for every action domain, without middle dots', () => {
    expect(ACTION_FILTERS[0][0]).toBe('');
    for (const [, label] of ACTION_FILTERS) expect(label).not.toContain('·');
  });

  it('is a settings page only owners and admins see', () => {
    expect(SETTINGS_NAV.flatMap(([, items]) => items).some(([p]) => p === '/audit-log')).toBe(true);
    expect(flattenNav().find((p) => p.path === '/audit-log').section).toBe('Settings');
    expect(CORE_PATHS).toContain('/audit-log');
    expect(ADMIN_PATHS).toContain('/audit-log');
    for (const role of ['owner', 'admin']) expect(pathAllowed({ role, user: {} }, '/audit-log')).toBe(true);
    for (const role of ['member', 'viewer']) expect(pathAllowed({ role, user: {} }, '/audit-log')).toBe(false);
    expect(pathAllowed({ role: 'viewer', user: {} }, '/members')).toBe(true);
  });
});
