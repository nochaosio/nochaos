import { describe, expect, it } from 'vitest';
import { accessFor, permissionSummary } from './profiles.js';

describe('access profiles', () => {
  it('summarises what a profile hides and makes read-only', () => {
    expect(permissionSummary({ logs: 'read', apm: 'none', metrics: 'read', alerts: 'write' })).toBe('no access: apm; read only: logs, metrics; write: alerts');
    expect(permissionSummary({})).toBe('everything the role allows');
  });
  it('tells the level of a module for the member', () => {
    expect(accessFor({ access_profile: { permissions: { logs: 'read' } } }, 'logs')).toBe('read');
    expect(accessFor({ access_profile: null }, 'logs')).toBe('role');
  });
});
