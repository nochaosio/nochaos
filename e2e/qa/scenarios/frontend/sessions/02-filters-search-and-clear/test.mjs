// Frontend > Sessions, scenario 02: search by attribute, "With errors", sorting and a facet change the
// list and the URL; "Clear filters" undoes them.
import { scenario } from '../../../lib/scenario.mjs';
import { RUN, UA, html, serve, sleep, snippet, visitor, waitSessions } from '../../_rum.mjs';

const PAGE = `/app-${RUN}`;
await scenario(import.meta.url, {
  title: 'Frontend > Sessions: search, filter by error, sort, facet and clear filters',
  objetivo: 'With hundreds of sessions, the user reaches the ones that matter by combining search, "with errors", sorting and facets (browser, OS, device), and goes back to the start with one click; everything in the URL to share.',
  pre: ['Account signed in as admin, `rum` module turned on', 'Browser snippet with the key of the scenario environment `QA_ENV` (default `qa-scn`)'],
  passos: ['3 visitors on `/app-<RUN>`: A (Chrome desktop) throws 2 errors, B (Chrome desktop) no error, C (iPhone) throws 1 error', 'Open Sessions (scenario environment, 15 min), search for `<RUN>`', 'Check "With errors"', 'Sort by "Most errors"', 'Click the Device facet "mobile"', 'Click "Clear N filters"'],
  entrada: '- every session has the attribute `run=<RUN>` (the free search matches attribute values)\n- A: 2 x `throw`; B: none; C (iPhone): 1 x `throw`',
  esperado: ['Search: URL `q=<RUN>`, "3 sessions"', '"With errors": URL `has_errors=true`, 2 rows (A and C)', '"Most errors": URL `sort=errors`, A before C', 'mobile facet: URL `device_type=mobile`, "1 session", 1 row (C)', 'Clear: URL without filters (range/env stay), the button disappears'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const page = (u) => { const n = Number(u.searchParams.get('e') || 0); return html('App', `<h1>App</h1><script>${Array.from({ length: n }, (_, i) => `setTimeout(() => { throw new Error('qa-s-${RUN} erro ${i + 1}'); }, ${300 + i * 400});`).join('')}</script>`); };
  const base = await serve(f, snippet(c, key), { [PAGE]: page });
  const visit = (e, opts = {}) => visitor(f, opts, async (p) => { await p.goto(`${base}${PAGE}?e=${e}`, { waitUntil: 'load' }); await sleep(2500); });
  const A = await visit(2); const B = await visit(0); const C = await visit(1, { ua: UA.iphone, mobile: true });
  const ws = await waitSessions(c, 3);
  const by = Object.fromEntries((ws.ss || []).map((s) => [s.session_id, s]));
  f.check('API: 3 sessions; errors A>0, B=0, C>0; C mobile', ws.ss?.length === 3 && by[A.sessionId]?.error_count > 0 && by[B.sessionId]?.error_count === 0 && by[C.sessionId]?.error_count > 0 && by[C.sessionId]?.device_type === 'mobile', JSON.stringify((ws.ss || []).map((s) => [s.session_id.slice(0, 8), s.error_count, s.device_type])));
  const sid = (x) => x.sessionId?.slice(0, 8);
  const visible = () => t.page.$$eval('#main tbody tr', (trs) => trs.map((r) => r.innerText));

  const t = await f.desk(`/sessions?range=15m&env=${key.environment}`);
  await t.type('user, url, attribute', RUN, { enter: true });
  t.expectUrl(new RegExp(`q=${RUN}`));
  await t.see('3 sessions', { label: 'search by RUN: 3 sessions' });
  await t.click('With errors', { within: '#main' });
  t.expectUrl(/has_errors=true/);
  await t.see('2 sessions', { label: '"With errors": 2 sessions' });
  let rows = await visible();
  f.ui('with errors: A and C, not B', rows.length === 2 && rows.some((r) => r.includes(sid(A))) && rows.some((r) => r.includes(sid(C))) && !rows.some((r) => r.includes(sid(B))), rows.map((r) => r.slice(0, 40)).join(' | '));
  await t.select('select:nth-of-type(2)', 'Most errors');
  t.expectUrl(/sort=errors/);
  rows = await visible();
  f.ui('"Most errors": A (2 errors) before C (1)', rows.findIndex((r) => r.includes(sid(A))) < rows.findIndex((r) => r.includes(sid(C))) && rows.findIndex((r) => r.includes(sid(A))) >= 0, rows.map((r) => r.slice(0, 20)).join(' | '));
  await t.shot('filtros', { selector: '#main .grid' }, 'Search, "With errors" and sorting applied');
  await t.click('mobile', { within: '#main .filters' });
  t.expectUrl(/device_type=mobile/);
  await t.see(/\b1 session(?!s)/, { label: 'mobile facet: "1 session"' });
  rows = await visible();
  f.ui('mobile facet: only C', rows.length === 1 && rows[0].includes(sid(C)), rows.map((r) => r.slice(0, 40)).join(' | '));
  await t.click('Clear', { within: '#main' });
  const u = new URL(t.page.url());
  f.ui('Clear removes search, errors, sorting and facet from the URL', !['q', 'has_errors', 'sort', 'device_type'].some((k) => u.searchParams.has(k)), u.search);
  await t.notSee('Clear ', { label: '"Clear N filters" button disappears' });
  t.clean();
});
