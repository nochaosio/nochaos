// Frontend > Sessions: list, filters and session detail (real collection is in qa/rum).
import { CFG } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Frontend > Sessions',
  objetivo: 'Verify the session list, the filters and the detail of a session over the RUM data already in the account, and the behavior without replay on the Pro plan.',
  pre: ['Account `e2e-tests` (Pro: `rum.replay=false`)', 'Sessions sent by qa/rum or suites/web in the last 24 h'],
  passos: ['`GET /api/sessions?range=24h`', 'Open `/sessions?range=24h` and crop the list', 'Open the detail of the first session and check "no recording on this plan"/"No recording"', 'Empty state with `env=qa-vazio`'],
  entrada: '- None (read only)',
  esperado: ['API 200', 'list or an explained empty state', 'detail opens; without replay on Pro, the screen says so'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const r = await c.get('/api/sessions?range=24h');
  const list = r.json?.sessions || r.json || [];
  f.check('GET /api/sessions returns 200', r.status === 200, `HTTP ${r.status}, ${Array.isArray(list) ? list.length : '?'} sessions`);
  f.info('replay enabled', String(c.me.limits?.rum?.replay));
  await f.screen('/sessions?range=24h', { label: 'Sessions', expect: [/Sessions/i],
    crops: [{ name: 'sessions-list', selector: '#main table', maxHeight: 600, caption: 'Sessions of the last 24 h' }, { name: 'sessions-filters', text: 'Filters', caption: 'Filters' }] });
  const id = Array.isArray(list) ? list[0]?.session_id : null;
  if (id) {
    const d = await c.get(`/api/sessions/${encodeURIComponent(id)}`);
    f.check('session detail responds', d.status === 200, `HTTP ${d.status}`);
    await f.screen(`/sessions/${encodeURIComponent(id)}`, { label: 'Session detail', expect: [/recording|replay|page/i],
      crops: [{ name: 'session-detail', selector: '#main', maxHeight: 700, caption: 'Session detail (no recording on the Pro plan)' }] });
  } else f.skip('session detail', 'no session in the last 24 h');
  await f.emptyState('/sessions?range=24h&env=qa-vazio', { label: 'Sessions with no data', want: /No sessions/i, crop: { name: 'sessions-empty', text: 'No sessions', caption: 'Empty state' } });
});
