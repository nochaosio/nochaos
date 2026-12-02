// 02-slow-lcp: the main image (largest element) arrives with a delay
// controlled by the server. Five visitors with delays of 1.0 / 2.0 / 3.0 /
// 4.5 / 5.0 s: known LCP per visitor, p75 = "poor", distribution 2/1/2.
import { App, compareVitals, uiEvidence, sleep } from '../../lib/harness.mjs';
import { noisePng } from '../../lib/png.mjs';

const HERO = noisePng(240, 112);

const DELAYS = (process.env.DELAYS || '1000,2000,3000,4500,5000').split(',').map(Number);
await new App(import.meta.url, { title: 'Slow LCP (delayed main image)' }).main(async (a) => {
  await a.serve({
    routes: (req, res, url) => { if (url.pathname !== '/hero.png') return false; res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(HERO); return true; },
    transform: (html, url) => html.replace('__DELAY__', String(Number(url.searchParams.get('d') || 4200))) });
  const oracles = [];
  for (const d of DELAYS) {
    oracles.push(await a.visitor({}, async (p) => {
      await p.goto(`${a.url}/?d=${d}`, { waitUntil: 'load', timeout: 30000 });
      await sleep(800);
      const o = { ...(await a.oracle(p)), delay: d };
      await a.stop(p);
      return o;
    }));
  }
  a.note('oracle', oracles);
  for (const o of oracles) a.check(`oracle: LCP ≈ injected delay (${o.delay} ms)`, o.lcp >= o.delay && o.lcp <= o.delay + 600, { expected: `${o.delay}..${o.delay + 600}`, got: o.lcp });
  const list = await a.waitSessions(DELAYS.length);
  a.check('sessions recorded', list.ss?.length === DELAYS.length, { expected: DELAYS.length, got: list.ss?.length });
  await a.waitPageViews(DELAYS.length);
  const { summary, perPage } = await compareVitals(a, oracles);
  a.check('LCP per page: stored value = measured in the browser', perPage.every((r) => r.LCP.sdk === r.LCP.oracle), { expected: perPage.map((r) => r.LCP.oracle), got: perPage.map((r) => r.LCP.sdk) });
  const l = summary.LCP;
  a.check('LCP p50/p75/p95 = percentile_cont of the 5 measurements', l.got && Math.abs(l.got.p50 - l.expected.p50) <= 1 && Math.abs(l.got.p75 - l.expected.p75) <= 1 && Math.abs(l.got.p95 - l.expected.p95) <= 1,
    { expected: [l.expected.p50, l.expected.p75, l.expected.p95], got: l.got && [l.got.p50, l.got.p75, l.got.p95], where: 'apps/services/internal/rumstore/stats.go:304' });
  a.check('LCP rating of the p75 = poor', l.got?.rating === 'poor', { expected: 'poor', got: l.got?.rating });
  a.check('LCP distribution good/needs/poor', l.got && l.got.good === l.expected.good && l.got.needs_improvement === l.expected.ni && l.got.poor === l.expected.poor,
    { expected: [l.expected.good, l.expected.ni, l.expected.poor], got: l.got && [l.got.good, l.got.needs_improvement, l.got.poor] });
  a.check('FCP stays good (text paints before the image)', summary.FCP.got?.rating === 'good', { expected: 'good', got: summary.FCP.got && `${summary.FCP.got.p75} ${summary.FCP.got.rating}` });
  const pages = (await a.api(`/api/rum/pages?range=1h&${a.A}`)).json?.pages || [];
  a.note('api_pages', pages);
  a.check('Pages: one url (query ?d= removed), 5 views, rating poor', pages.length === 1 && pages[0].views === DELAYS.length && pages[0].rating === 'poor' && Math.abs(pages[0].lcp_p75 - l.expected.p75) <= 1,
    { expected: `1 url, ${DELAYS.length} views, poor, lcp_p75 ${l.expected.p75}`, got: pages.map((x) => `${x.url.replace(a.url, '')} ${x.views} ${x.rating} ${x.lcp_p75}`) });
  // Slow page marker for poor LCP.
  const slow = oracles.filter((o) => o.lcp > 4000);
  let withMarker = 0;
  for (const o of slow) { const s = await a.session(o.sessionId); if ((s.markers || []).some((m) => m.type === 'slow_page' && m.label.startsWith('LCP'))) withMarker++; }
  a.check('"slow page" marker on sessions with LCP > 4 s', withMarker === slow.length, { expected: slow.length, got: withMarker });
  const sorted = [...oracles].sort((x, y) => y.lcp - x.lcp);
  await uiEvidence(a, { sessionId: sorted[0].sessionId });
});
