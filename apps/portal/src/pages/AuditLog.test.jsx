import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

let me;
vi.mock('../lib/context.jsx', async (importOriginal) => ({ ...(await importOriginal()), useMe: () => ({ me }) }));
vi.mock('../components/Shell.jsx', () => ({ Page: ({ children }) => children }));
vi.mock('../api.js', () => ({ api: { auditEvents: () => new Promise(() => {}), auditExportUrl: (q) => `/api/audit/export?action=${q.action || ''}` } }));

const { default: AuditLog } = await import('./AuditLog.jsx');

const render = (path = '/audit-log') => renderToString(<MemoryRouter initialEntries={[path]}><AuditLog /></MemoryRouter>);

describe('Audit log page', () => {
  it('shows filters and the export to admins', () => {
    me = { role: 'admin', user: {} };
    const html = render('/audit-log?action=api_key');
    expect(html).toContain('Export CSV');
    expect(html).toContain('All actions');
    expect(html).toContain('/api/audit/export?action=api_key');
    expect(html).not.toContain('·');
  });

  it('tells members and viewers it is for admins', () => {
    for (const role of ['member', 'viewer']) {
      me = { role, user: {} };
      const html = render();
      expect(html).toContain('Only owners and admins see the audit log');
      expect(html).not.toContain('Export CSV');
    }
  });
});
