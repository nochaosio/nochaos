// 08-multi-page-session: full navigation through 6 pages (one revisited,
// one with ?ref= and another with #fragment) in the same tab.
//   Visitor A: identify() after the 1st batch (goes through the /identify endpoint) and
//              setAttributes({ plano: 'ouro' }) on the 3rd page.
//   Visitor B: identify() right at init (goes in the meta of the 1st batch).
//   Visitor C: anonymous; opens the 2nd page in a new tab (new session per tab).
// Expected: 1 session per tab; urls grouped without query/fragment; page_count = distinct urls;
// duration ≈ test wall clock; users identified; late attribute present.
import { App, uiEvidence, sleep } from '../../lib/harness.mjs';

const TITLES = { '/': 'Home', '/produto/1': 'Product 1', '/produto/2': 'Product 2', '/checkout': 'Checkout', '/obrigado': 'Thank you' };
const JOURNEY = ['/', '/produto/1?ref=email', '/produto/2', '/produto/1#avaliacoes', '/checkout', '/obrigado'];
const DISTINCT = ['/', '/produto/1', '/produto/2', '/checkout', '/obrigado'];
await new App(import.meta.url, { title: 'Session across several pages' }).main(async (a) => {
  const { readFileSync } = await import('node:fs');
  const tpl = readFileSync(new URL('./site/page.html', import.meta.url), 'utf8');
  await a.serve({
    routes: (req, res, url) => {
      if (!(url.pathname in TITLES)) return false;
      const html = tpl.replace('<!--NOCHAOS-->', a.snippet()).replaceAll('__TITLE__', TITLES[url.pathname]);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); return true;
    },
  });
  const walk = async (p, { onPage } = {}) => {
    const ids = [];
    const t0 = Date.now();
    for (let i = 0; i < JOURNEY.length; i++) {
      await p.goto(`${a.url}${JOURNEY[i]}`, { waitUntil: 'networkidle2' });
      ids.push(await p.evaluate(() => window.__rec?.sessionId));
      if (onPage) await onPage(i);
      await sleep(i === 0 ? 6500 : 2500); // the 1st page waits for the 1st batch (5 s flush)
    }
    // sessionId: the harness redoes the visit if the SDK did not load (machine network).
    return { ids, wallMs: Date.now() - t0, sessionId: ids.every(Boolean) ? ids[0] : null };
  };
  const A = await a.visitor({}, async (p) => {
    const r = await walk(p, { onPage: async (i) => {
      if (i === 1) await p.evaluate(() => window.__rec.identify({ id: 'cliente-123', email: 'Ana.Silva@Example.com', name: 'Ana Silva' }));
      if (i === 2) await p.evaluate(() => window.__rec.setAttributes({ plano: 'ouro' }));
    } });
    const t = Date.now(); await a.stop(p);
    return { ...r, stopAt: t };
  });
  const B = await a.visitor({}, async (p) => {
    await p.evaluateOnNewDocument(() => { const iv = setInterval(() => { if (window.__rec) { window.__rec.identify({ id: 'cliente-456', email: 'bruno@example.com' }); clearInterval(iv); } }, 1); });
    const r = await walk(p);
    await a.stop(p);
    return r;
  });
  const C = await a.visitor({}, async (p) => {
    await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
    await sleep(6000);
    // Attribute set on the SAME page, after the 1st batch went out.
    await p.evaluate(() => window.__rec.setAttributes({ etapa: 'pos-lote' }));
    await sleep(6000);
    const first = await p.evaluate(() => window.__rec.sessionId);
    const tab = await p.browser().newPage();
    await tab.setUserAgent(await p.browser().userAgent());
    await tab.goto(`${a.url}/produto/2`, { waitUntil: 'networkidle2' });
    await sleep(6000);
    const second = await tab.evaluate(() => window.__rec.sessionId);
    await tab.evaluate(() => window.__rec.stop()); await a.stop(p);
    return { first, second, sessionId: first && second ? first : null };
  });
  a.note('visitors', { A, B, C });
  a.check('A: same session id on every page of the tab', new Set(A.ids).size === 1, { expected: 1, got: new Set(A.ids).size });
  a.check('C: new tab = new session (sessionStorage is per tab)', C.first && C.second && C.first !== C.second, { expected: 'different ids', got: `${C.first?.slice(0, 8)} / ${C.second?.slice(0, 8)}`, soft: true });
  const list = await a.waitSessions(4);
  a.check('4 sessions (A, B and the two tabs of C)', list.ss?.length === 4, { expected: 4, got: list.ss?.length });
  await sleep(4000);
  const rel = (u) => (u || '').replace(a.url, '') || '/';
  const dA = await a.session(A.ids[0]);
  const dB = await a.session(B.ids[0]);
  a.note('session_A', { urls: dA.urls, page_count: dA.page_count, page_views: dA.page_views?.map((x) => rel(x.url)), duration_ms: dA.duration_ms, user: dA.user, attributes: dA.attributes, counters: dA.counters, entry: dA.entry_url, exit: dA.exit_url, has_gaps: dA.has_gaps });
  const urls = (dA.urls || []).map(rel);
  a.check('A: distinct urls, no query or fragment', DISTINCT.every((u) => urls.includes(u)) && urls.length === DISTINCT.length, { expected: DISTINCT, got: urls });
  const sA = (list.ss || []).find((x) => x.session_id === A.ids[0]) || {};
  a.check('A: page_count = 5 distinct urls', sA.page_count === DISTINCT.length, { expected: DISTINCT.length, got: sA.page_count });
  a.check('A: entry / and exit /obrigado', rel(dA.entry_url) === '/' && rel(dA.exit_url) === '/obrigado', { expected: '/ → /obrigado', got: `${rel(dA.entry_url)} → ${rel(dA.exit_url)}` });
  a.check('A: navigations = 6 page loads', dA.counters?.navigations === JOURNEY.length, { expected: JOURNEY.length, got: dA.counters?.navigations });
  a.check('A: duration ≈ test wall-clock time (±3 s)', Math.abs(dA.duration_ms - A.wallMs) <= 3000, { expected: A.wallMs, got: dA.duration_ms });
  a.check('A: identified after the 1st batch (/identify endpoint)', dA.user?.id === 'cliente-123' && dA.user?.email === 'ana.silva@example.com' && dA.user?.anonymous === false, { expected: 'cliente-123 / ana.silva@example.com', got: dA.user });
  a.check('A: setAttributes() before changing page reaches the session (meta resent on every load)', dA.attributes?.plano === 'ouro', { expected: 'plano=ouro', got: dA.attributes });
  const dC = await a.session(C.first);
  a.note('session_C1', { attributes: dC.attributes });
  a.check('C: setAttributes() after the 1st batch, on the same page, reaches the session', dC.attributes?.etapa === 'pos-lote', { expected: 'etapa=pos-lote', got: dC.attributes, where: 'apps/sdk-browser/src/index.ts:153 and :186 (attributes only in the meta of the 1st batch of each page)' });
  a.check('A: no batch gaps', !dA.has_gaps, { expected: false, got: dA.has_gaps });
  a.check('B: identified at init (meta of the 1st batch)', dB.user?.id === 'cliente-456' && dB.user?.email === 'bruno@example.com', { expected: 'cliente-456', got: dB.user });
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  a.note('api_overview', ov);
  a.check('overview: 2 unique users, 4 sessions', ov.unique_users === 2 && ov.sessions === 4, { expected: '2 / 4', got: `${ov.unique_users} / ${ov.sessions}` });
  a.check('overview: page views = 5 (A) + 5 (B) + 1 + 1 (C)', ov.page_views === 12, { expected: 12, got: ov.page_views });
  const pages = (await a.api(`/api/rum/pages?range=1h&${a.A}`)).json?.pages || [];
  a.note('api_pages', pages.map((x) => ({ url: rel(x.url), views: x.views, sessions: x.sessions })));
  const p1 = pages.find((x) => rel(x.url) === '/produto/1');
  a.check('Pages: /produto/1 groups ?ref= and #avaliacoes (views per session)', p1 && p1.sessions === 2, { expected: 'sessions 2', got: p1 && `views ${p1.views} sessions ${p1.sessions}` });
  a.check('Pages: a revisit in the same session counts as a new page view', p1?.views === 4, { expected: 4, got: p1?.views, soft: true, where: 'apps/services/internal/db/migrations/016_rum_sessions.sql:95 (PK tenant, session, url)' });
  const q = (await a.api(`/api/sessions?range=1h&q=${encodeURIComponent('ana.silva@example.com')}&${a.A}`)).json?.sessions || [];
  a.check('free-text search by e-mail finds the session of A', q.length === 1 && q[0].session_id === A.ids[0], { expected: 1, got: q.length });
  const byUser = (await a.api(`/api/sessions?range=1h&user_id=cliente-123`)).json?.sessions || [];
  a.check('user_id filter', byUser.some((x) => x.session_id === A.ids[0]), { expected: 'session of A', got: byUser.length });
  await uiEvidence(a, { sessionId: A.ids[0], pagesText: a.url.replace('http://', '') });
  const page = await a.portal();
  await a.open(page, `/sessions/${A.ids[0]}`, { settle: 3000 });
  await a.shotInspector(page, 'ui-session-info.png', 'Info');
});
