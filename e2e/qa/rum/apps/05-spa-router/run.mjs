// 05-spa-router: SPA with client-side routing (pushState/popstate, like
// React Router). Each visitor loads "/" once and navigates through 4 routes
// without reloading, spending 6 s on each, plus a browser "back".
// Expected (correct): one page view per visited route, session navigations and
// urls = routes, load vitals attributed to "/" (the only real load).
import { App, uiEvidence, sleep } from '../../lib/harness.mjs';

const ROUTES = ['/produtos', '/produtos/42', '/carrinho'];
const DWELL = Number(process.env.DWELL || 6000);
const VISITORS = 2;
await new App(import.meta.url, { title: 'SPA with client-side routing' }).main(async (a) => {
  await a.serve({ spa: true });
  const visits = [];
  for (let v = 0; v < VISITORS; v++) {
    visits.push(await a.visitor({}, async (p) => {
      await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
      const load = await a.oracle(p);
      await sleep(DWELL);
      for (const r of ROUTES) { await p.click(`a[href="${r}"]`); await sleep(DWELL); }
      await p.goBack(); await sleep(1500); // popstate: back to /produtos/42
      const path = await p.evaluate(() => location.pathname);
      const o = { ...load, finalPath: path };
      await a.stop(p);
      return o;
    }));
  }
  a.note('oracle', visits);
  const list = await a.waitSessions(VISITORS);
  a.check('one session per visitor (no reload, the session does not split)', list.ss?.length === VISITORS, { expected: VISITORS, got: list.ss?.length });
  await sleep(5000);
  const expectedUrls = ['/', ...ROUTES];
  const d = await a.session(visits[0].sessionId);
  a.note('session_detail', { urls: d.urls, page_views: d.page_views, counters: d.counters, entry: d.entry_url, exit: d.exit_url, markers: d.markers });
  const rel = (u) => (u || '').replace(a.url, '') || '/';
  const urls = (d.urls || []).map(rel);
  a.check('session urls = visited routes', expectedUrls.every((u) => urls.includes(u)), { expected: expectedUrls, got: urls, where: 'apps/sdk-browser/src/index.ts (no history.pushState hook)' });
  a.check('navigations = 4 routes + back', d.counters?.navigations >= expectedUrls.length, { expected: `>= ${expectedUrls.length}`, got: d.counters?.navigations });
  a.check('exit url = final route (/produtos/42)', rel(d.exit_url) === visits[0].finalPath, { expected: visits[0].finalPath, got: rel(d.exit_url) });
  const pv = (d.page_views || []).map((x) => rel(x.url));
  a.check('page views: one per route (soft navigation)', expectedUrls.every((u) => pv.includes(u)), { expected: expectedUrls, got: pv });
  const pvRoot = (d.page_views || []).find((x) => rel(x.url) === '/');
  a.check('load LCP attributed to "/"', pvRoot && pvRoot.vitals?.lcp_ms === visits[0].lcp, { expected: `/ = ${visits[0].lcp} ms`, got: (d.page_views || []).map((x) => `${rel(x.url)}=${x.vitals?.lcp_ms ?? '—'}`) });
  const wrong = (d.page_views || []).filter((x) => rel(x.url) !== '/' && x.vitals?.lcp_ms != null);
  a.check('no SPA route inherits the initial load LCP', wrong.length === 0, { expected: 0, got: wrong.map((x) => `${rel(x.url)} LCP ${x.vitals.lcp_ms}`) });
  const pages = (await a.api(`/api/rum/pages?range=1h&${a.A}`)).json?.pages || [];
  a.note('api_pages', pages);
  a.check('Pages: one row per route with views = visitors', expectedUrls.every((u) => pages.find((x) => rel(x.url) === u)?.views === VISITORS), { expected: expectedUrls.map((u) => `${u}=${VISITORS}`), got: pages.map((x) => `${rel(x.url)}=${x.views}`) });
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  a.check('overview: page views = routes × visitors', ov.page_views === expectedUrls.length * VISITORS, { expected: expectedUrls.length * VISITORS, got: ov.page_views });
  await uiEvidence(a, { sessionId: visits[0].sessionId });
});
