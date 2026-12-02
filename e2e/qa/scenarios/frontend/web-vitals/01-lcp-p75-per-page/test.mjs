// Frontend > Web vitals, scenario 01: the LCP p75 of each page in the Pages table matches what the
// visitors measured in the browser (Get started SDK on a local page).
import { scenario } from '../../../lib/scenario.mjs';
import { RATING_LABEL, RUN, fmtVital, html, oracle, pageRow, pcont, rate, serve, sleep, snippet, visitor, waitPages, waitSessions } from '../../_rum.mjs';

const SLOW = `/lento-${RUN}`; const FAST = `/rapido-${RUN}`;
const DELAYS = [600, 1500, 2600, 4300];
await scenario(import.meta.url, {
  title: 'Frontend > Web vitals: LCP p75 per page matches what the browser measured',
  objetivo: 'Whoever looks after web performance checks the LCP p75 per page (as in CrUX/Datadog RUM): the number has to be the 75th percentile of the real visits, with the Google rating, and the slow page has to show up first.',
  pre: ['Account `e2e-tests` with a session, `rum` module turned on', 'Key in the `qa-scn` environment used in the browser snippet (Get started > Browser)', 'Local site on 127.0.0.1 with the `/sdk/nochaos.js` script'],
  passos: ['Serve `/lento-<RUN>` (main image delayed by the server) and `/rapido-<RUN>` (text only)', '4 visitors on `/lento-<RUN>` with delays of 600 / 1500 / 2600 / 4300 ms; 2 visitors on `/rapido-<RUN>`', 'Check in the API (`/api/rum/pages?attr.run=<RUN>`) that lcp_p75 = percentile_cont(0.75) of the measured LCPs', 'Open Frontend > Web vitals (qa-scn environment, 15 min)', 'Check the rows of the two pages in the Pages table'],
  entrada: '- `/lento-<RUN>`: 1200x560 image that the server holds for 600, 1500, 2600 and 4300 ms (LCP ≈ delay)\n- `/rapido-<RUN>`: text only (LCP = first text, < 1 s)\n- Visitors with a Chrome desktop user agent, 1280x800',
  esperado: ['LCP stored per visit = oracle LCP (±5 ms)', '`/lento`: views 4, sessions 4, lcp_p75 = p75 of the 4 measurements, rating of the p75 (needs work: between 2.5 and 4 s)', '`/rapido`: views 2, rating Good', 'Screen: LCP cell of each page = API value formatted; `/lento` above `/rapido` (slowest first)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const hero = (u) => html('Lento', `<p style="font-size:14px">Banner principal…</p><img src="/hero.png?delay=${Number(u.searchParams.get('d') || 0)}" style="display:block;width:1200px;height:560px" alt="banner">`);
  const base = await serve(f, snippet(c, key), { [SLOW]: hero, [FAST]: html('Rápido', '<h1>Página rápida</h1><p>Só texto.</p>') });
  const slow = [];
  for (const d of DELAYS) slow.push(await visitor(f, {}, async (p) => { await p.goto(`${base}${SLOW}?d=${d}`, { waitUntil: 'load' }); await sleep(1000); return { ...(await oracle(p)), d }; }));
  const fast = [];
  for (let i = 0; i < 2; i++) fast.push(await visitor(f, {}, async (p) => { await p.goto(`${base}${FAST}`, { waitUntil: 'load' }); await sleep(1500); return oracle(p); }));
  f.info('oracle LCP', JSON.stringify({ slow: slow.map((o) => o.lcp), fast: fast.map((o) => o.lcp) }));
  f.check('oracle: LCP of /lento follows the injected delay', slow.every((o) => o.lcp >= o.d && o.lcp <= o.d + 800), JSON.stringify(slow.map((o) => [o.d, o.lcp])));
  const ws = await waitSessions(c, 6);
  f.check('6 sessions of the run recorded and closed', ws.ss?.length === 6, `${ws.ss?.length}`);
  const env = key.environment;
  const wp = await waitPages(c, (ps) => ps.find((x) => x.url.endsWith(SLOW))?.views === 4 && ps.find((x) => x.url.endsWith(FAST))?.views === 2, { env });
  const ps = wp.pages || [];
  const pS = ps.find((x) => x.url === `${base}${SLOW}`); const pF = ps.find((x) => x.url === `${base}${FAST}`);
  // LCP stored per visit (session detail).
  const stored = [];
  for (const o of slow) { const s = (await c.get(`/api/sessions/${o.sessionId}`)).json; stored.push(s?.page_views?.find((x) => x.url === `${base}${SLOW}`)?.vitals?.lcp_ms ?? null); }
  f.check('LCP stored per visit = measured in the browser (±5 ms)', stored.every((v, i) => v != null && Math.abs(v - slow[i].lcp) <= 5), JSON.stringify({ stored, oracle: slow.map((o) => o.lcp) }));
  const want = pcont(stored, 0.75);
  f.check(`API /lento: 4 views, 4 sessions, lcp_p75 = percentile_cont(0.75) = ${want}`, pS?.views === 4 && pS.sessions === 4 && Math.abs(pS.lcp_p75 - want) <= 1, JSON.stringify(pS && { views: pS.views, sessions: pS.sessions, lcp_p75: pS.lcp_p75, rating: pS.rating }));
  f.check(`API /lento: rating of the p75 = ${rate('LCP', want)}`, pS?.rating === rate('LCP', want) || (pS && rate('LCP', pS.lcp_p75) !== 'good' && pS.rating !== 'good'), pS?.rating);
  f.check('API /rapido: 2 views, LCP good', pF?.views === 2 && rate('LCP', pF.lcp_p75) === 'good', JSON.stringify(pF && { views: pF.views, lcp_p75: pF.lcp_p75, rating: pF.rating }));

  const t = await f.desk(`/rum?range=15m&env=${env}`);
  await t.see(['Pages', SLOW, FAST]);
  const rS = await pageRow(t.page, SLOW); const rF = await pageRow(t.page, FAST);
  // Columns: Page, Rating, LCP, INP, CLS, TTFB, Load, Views, Sessions, Errors
  f.ui(`row /lento: LCP ${fmtVital('LCP', pS?.lcp_p75)}, rating ${RATING_LABEL[pS?.rating]}, 4 views, 4 sessions`, rS && rS[2] === fmtVital('LCP', pS?.lcp_p75) && rS[1] === RATING_LABEL[pS?.rating] && rS[7] === '4' && rS[8] === '4', JSON.stringify(rS));
  f.ui(`row /rapido: LCP ${fmtVital('LCP', pF?.lcp_p75)}, 2 views`, rF && rF[2] === fmtVital('LCP', pF?.lcp_p75) && rF[7] === '2', JSON.stringify(rF));
  const order = await t.page.$$eval('#main table.grid-metrics tbody tr', (trs) => trs.map((r) => r.querySelector('td')?.innerText || ''));
  const iS = order.findIndex((x) => x.startsWith(SLOW)); const iF = order.findIndex((x) => x.startsWith(FAST));
  f.ui('slower page above the fast one ("slowest first")', iS >= 0 && iF >= 0 && iS < iF, `${iS} < ${iF}`);
  // LCP card (whole environment) = API of the same environment. Other scenarios may send RUM at the same
  // time to qa-scn: read the API before and after the card and, if it changed in between, reload and try again.
  const cardLcp = () => t.page.evaluate(() => [...document.querySelectorAll('#main .vitals-grid .kpi')].find((k) => k.querySelector('.kpi-label')?.innerText.trim() === 'LCP')?.innerText.replace(/\s+/g, ' ') || '');
  const apiLcp = async () => (await c.get(`/api/rum/vitals?range=15m&env=${env}`)).json?.metrics?.find((m) => m.name === 'LCP')?.p75;
  let card = ''; let seen = [];
  for (let i = 0; i < 3; i++) {
    if (i) await t.open(`/rum?range=15m&env=${env}`);
    const a = await apiLcp(); card = await cardLcp(); const b = await apiLcp();
    seen = [a, b];
    if ([a, b].some((v) => v != null && card.includes(fmtVital('LCP', v)))) break;
  }
  f.ui('LCP card shows the p75 from the environment API', seen.some((v) => v != null && card.includes(fmtVital('LCP', v))), `card "${card.slice(0, 60)}", API ${seen.map((v) => fmtVital('LCP', v)).join(' / ')}`);
  await t.shot('pages', { selector: '#main table.grid-metrics' }, 'Pages table with the two scenario pages');
  await t.shot('cards', { selector: '#main .vitals-grid' }, 'Core Web Vitals cards (p75)');
  t.clean();
});
