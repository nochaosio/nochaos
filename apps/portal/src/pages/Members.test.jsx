import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

// Regression for the Members page crash on multi-seat accounts: `org` was
// declared inside the personal-account branch and read outside it.
let me;
vi.mock('../lib/context.jsx', async (importOriginal) => ({ ...(await importOriginal()), useMe: () => ({ me }) }));
vi.mock('../components/Shell.jsx', () => ({ Page: ({ children }) => children }));
vi.mock('../api.js', () => ({ api: { members: () => new Promise(() => {}), invitations: () => new Promise(() => {}) } }));

const { default: Members } = await import('./Members.jsx');

const base = (seats, tenant) => ({
  user: { username: 'owner', role: 'owner' }, role: 'owner',
  limits: { max_members: seats.max }, tenant,
});

describe('Members page', () => {
  it('renders the full page for a multi-seat account (no crash)', () => {
    me = base({ max: 20 }, { org_name: 'Acme' });
    const html = renderToString(<Members />);
    expect(html).toContain('Invite a colleague');
    expect(html).toContain('Open invitations');
  });

  it('renders when the account has no name or no tenant object', () => {
    me = base({ max: 8 }, { org_name: '' });
    expect(() => renderToString(<Members />)).not.toThrow();
    me = base({ max: 8 }, undefined);
    expect(() => renderToString(<Members />)).not.toThrow();
  });

  it('shows the company upsell on single-seat accounts', () => {
    me = base({ max: 1 }, {});
    expect(renderToString(<Members />)).toContain('Members are part of company accounts');
  });
});
