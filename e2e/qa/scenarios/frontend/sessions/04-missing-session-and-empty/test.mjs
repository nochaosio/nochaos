// Frontend > Sessions, scenario 04: a link to a session that does not exist explains and offers a way back;
// a search with no results and an environment without data show the empty state.
import { randomUUID } from 'node:crypto';
import { scenario } from '../../../lib/scenario.mjs';
import { RUN } from '../../_rum.mjs';

await scenario(import.meta.url, {
  title: 'Frontend > Sessions: missing session, search with no results and empty environment',
  objetivo: 'An old link (session expired by retention) or a mistyped one must not give a blank page; a search with no results says what to do.',
  pre: ['Account `e2e-tests` with a session, `rum` module turned on'],
  passos: ['Open `/sessions/<random uuid>`', 'Click "Back to sessions"', 'Search for `zzz-<RUN>` in the list', 'Open `/sessions?env=qa-s-<RUN>-vazio`', '`GET /api/sessions?sort=xyz`'],
  entrada: '- random uuid (v4)\n- search `zzz-<RUN>`',
  esperado: ['Detail: error message (not found), no JS exception, "Back to sessions" button -> `/sessions`', 'Search: "No sessions match" with the hint to widen the time range', 'Empty environment: "No sessions match"', 'API: invalid sort -> 400'],
}, async (f) => {
  const c = await f.signIn();
  const id = randomUUID();
  const r = await c.get(`/api/sessions/${id}`);
  f.check('API: missing session -> 404', r.status === 404, `HTTP ${r.status} ${r.json?.error || ''}`);
  const t = await f.desk(`/sessions/${id}`);
  await t.see([/not found|does not exist|no session/i, 'Back to sessions'], { label: 'the detail explains the session does not exist' });
  await t.shot('inexistente', { selector: '#main' }, 'Missing session');
  const js = t.state.errors.filter((e) => e.startsWith('pageerror'));
  f.ui('no JS exception on the missing session', js.length === 0, js.join(' | '));
  await t.click('Back to sessions', { within: '#main' });
  t.expectUrl(/\/sessions(\?|$)/);
  await t.type('user, url, attribute', `zzz-${RUN}`, { enter: true });
  await t.see(['No sessions match', 'Widen the time range'], { label: 'search with no results explains' });
  await t.shot('vazio', { text: 'No sessions match' }, 'Search with no results');
  await t.open(`/sessions?env=qa-s-${RUN}-vazio`);
  await t.see('No sessions match', { label: 'environment without data: empty state' });
  const bad = await c.get('/api/sessions?range=1h&sort=xyz');
  f.check('API: invalid sort -> 400', bad.status === 400, `HTTP ${bad.status} ${bad.json?.error || ''}`);
});
