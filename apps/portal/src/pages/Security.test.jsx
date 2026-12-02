import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

let me;
vi.mock('../lib/context.jsx', async (importOriginal) => ({ ...(await importOriginal()), useMe: () => ({ me, refresh: async () => {} }) }));
vi.mock('../components/Shell.jsx', () => ({ Page: ({ children }) => children }));
vi.mock('../api.js', () => ({
  api: { mfaStatus: () => new Promise(() => {}), accountSecurity: () => new Promise(() => {}) },
}));

const { default: Security, MfaRequired, MfaSetup, qrSrc, recoveryText } = await import('./Security.jsx');
const { MfaStep } = await import('./Auth.jsx');
const { SETTINGS_NAV } = await import('../lib/nav.js');
const { CORE_PATHS } = await import('../lib/features.js');

describe('Security page', () => {
  it('draws the QR code as an image, never as markup', () => {
    const src = qrSrc('<svg xmlns="http://www.w3.org/2000/svg"><path d="M4 4h1v1h-1z"/></svg>');
    expect(src.startsWith('data:image/svg+xml;utf8,')).toBe(true);
    expect(src).not.toContain('<');
  });

  it('writes every recovery code in the text file', () => {
    const codes = ['aaaa-bbbb-cccc-dddd', 'eeee-ffff-gggg-hhhh'];
    const txt = recoveryText(codes, 'ana@example.com');
    for (const c of codes) expect(txt).toContain(c);
    expect(txt).toContain('ana@example.com');
    expect(txt).not.toContain(String.fromCharCode(0xb7));
  });

  it('renders for a regular user', () => {
    me = { user: { email: 'ana@example.com', username: 'ana' }, role: 'owner', tenant: {} };
    expect(renderToString(<Security />)).toContain('Two-factor authentication');
  });

  it('starts the set-up with the password', () => {
    const html = renderToString(<MfaSetup who="ana@example.com" onDone={() => {}} />);
    expect(html).toContain('authenticator app');
    expect(html).toContain('current-password');
  });

  it('asks a member of a strict account to enrol, with a way out', () => {
    const html = renderToString(<MemoryRouter><MfaRequired me={{ user: { email: 'm@example.com' }, tenant: { org_name: 'Acme' } }} refresh={() => {}} /></MemoryRouter>);
    expect(html).toContain('Acme requires two-factor authentication');
    expect(html).toContain('Sign out');
  });

  it('is listed in the settings and always on', () => {
    expect(SETTINGS_NAV.flatMap(([, items]) => items).some(([path]) => path === '/security')).toBe(true);
    expect(CORE_PATHS).toContain('/security');
  });
});

describe('Sign-in second step', () => {
  it('asks for the 6-digit code with one-time-code autofill', () => {
    const html = renderToString(<MfaStep token="t" onDone={() => {}} onRestart={() => {}} />);
    expect(html).toContain('6-digit code');
    expect(html).toContain('one-time-code');
    expect(html).toContain('Use a recovery code');
  });
});
