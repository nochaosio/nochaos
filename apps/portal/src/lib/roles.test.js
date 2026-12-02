import { describe, expect, it, vi } from 'vitest';

// An extension that marks some accounts read-only (lib/extensions.js readOnly).
vi.mock('@nochaos/extensions', () => ({ default: { readOnly: (me) => (me.user?.shared ? 'This shared account is read-only.' : null) } }));
const { can, readOnlyReason, roleOf } = await import('./roles.js');

describe('roles', () => {
  it('orders roles', () => {
    expect(can({ role: 'owner', user: {} }, 'admin')).toBe(true);
    expect(can({ role: 'admin', user: {} }, 'owner')).toBe(false);
    expect(can({ role: 'member', user: {} }, 'member')).toBe(true);
    expect(can({ role: 'viewer', user: {} }, 'member')).toBe(false);
    expect(can({ role: 'owner', user: {} }, 'bogus')).toBe(false);
    expect(can(null, 'viewer')).toBe(true);
  });
  it('treats a read-only account as a viewer', () => {
    const shared = { role: 'owner', user: { shared: true } };
    expect(roleOf(shared)).toBe('viewer');
    expect(can(shared, 'member')).toBe(false);
    expect(readOnlyReason(shared, 'admin')).toMatch(/shared/);
    expect(roleOf({ role: 'owner', user: {} })).toBe('owner');
    expect(readOnlyReason({ role: 'member', user: {} }, 'admin')).toMatch(/member/);
    expect(readOnlyReason({ role: 'admin', user: {} }, 'admin')).toBeNull();
  });
});
