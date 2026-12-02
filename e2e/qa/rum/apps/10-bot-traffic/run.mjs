// 10-bot-traffic: three visitors on the same page.
//   human    : Chromium with a common desktop Chrome UA
//   headless : headless Chromium with the default UA ("HeadlessChrome")
//   googlebot: Googlebot UA
// Expected: all 3 sessions in the list (device facet "bot" = 2); Web vitals,
// overview, Pages and breakdowns count only the human; ?bots=include counts all 3.
import { App, UA, compareVitals, uiEvidence, sleep } from '../../lib/harness.mjs';

await new App(import.meta.url, { title: 'Bot traffic' }).main(async (a) => {
  await a.serve();
  const visit = (ua) => a.visitor({ ua }, async (p) => {
    await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
    await sleep(1200); await p.click('#ok'); await sleep(500);
    const o = { ...(await a.oracle(p)), ua: await p.evaluate(() => navigator.userAgent) };
    await a.stop(p);
    return o;
  });
  const human = await visit(UA.desktop);
  const headless = await visit(null);
  const googlebot = await visit(UA.googlebot);
  a.note('oracle', { human, headless, googlebot });
  a.check('default headless Chromium UA contains HeadlessChrome', /HeadlessChrome/.test(headless.ua), { expected: 'HeadlessChrome', got: headless.ua });
  const list = await a.waitSessions(3);
  const by = Object.fromEntries((list.ss || []).map((s) => [s.session_id, s]));
  a.check('session list shows all 3 (bots included)', list.ss?.length === 3, { expected: 3, got: list.ss?.length });
  a.check('headless classified as bot', by[headless.sessionId]?.device_type === 'bot', { expected: 'bot', got: by[headless.sessionId]?.device_type });
  a.check('Googlebot classified as bot', by[googlebot.sessionId]?.device_type === 'bot', { expected: 'bot', got: by[googlebot.sessionId]?.device_type });
  a.check('human classified as desktop', by[human.sessionId]?.device_type === 'desktop', { expected: 'desktop', got: by[human.sessionId]?.device_type });
  a.check('device facet: bot 2, desktop 1', (list.j?.facets?.device_type || []).find((f) => f.value === 'bot')?.count === 2, { expected: 'bot 2', got: list.j?.facets?.device_type });
  await a.waitPageViews(3, { bots: true });
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  const ovb = (await a.api(`/api/rum/overview?range=1h&${a.A}&bots=include`)).json || {};
  a.note('api_overview', { without_bots: ov, with_bots: ovb });
  a.check('overview without bots: 1 session, 1 page view', ov.sessions === 1 && ov.page_views === 1, { expected: '1/1', got: `${ov.sessions}/${ov.page_views}` });
  a.check('overview ?bots=include: 3 sessions', ovb.sessions === 3, { expected: 3, got: ovb.sessions });
  const { summary } = await compareVitals(a, [human]);
  a.check('vitals: only the human sample', summary.LCP.got?.samples === 1 && summary.LCP.got.p75 === human.lcp, { expected: `1 sample, LCP ${human.lcp}`, got: summary.LCP.got && `${summary.LCP.got.samples} samples, LCP ${summary.LCP.got.p75}` });
  const vb = (await a.api(`/api/rum/vitals?range=1h&${a.A}&bots=include`)).json || {};
  a.check('vitals ?bots=include: 3 page views', vb.page_views === 3, { expected: 3, got: vb.page_views });
  const pages = (await a.api(`/api/rum/pages?range=1h&${a.A}`)).json?.pages || [];
  a.check('Pages without bots: views 1', pages[0]?.views === 1, { expected: 1, got: pages[0]?.views });
  const top = (await a.api(`/api/rum/top?range=1h&dimension=device_type&${a.A}`)).json?.rows || [];
  a.check('device breakdown without bot', !top.some((r) => r.value === 'bot') && top.find((r) => r.value === 'desktop')?.sessions === 1, { expected: 'desktop 1, no bot', got: top.map((r) => `${r.value} ${r.sessions}`) });
  const bots = (await a.api(`/api/sessions?range=1h&${a.A}&device_type=bot`)).json?.sessions || [];
  a.check('device_type=bot filter on the list', bots.length === 2, { expected: 2, got: bots.length });
  // A bot that identifies itself as plain Chrome (fake UA) cannot be detected: documented in docs/rum.md.
  await uiEvidence(a, { sessionId: headless.sessionId, inspector: false });
  const page = await a.portal();
  await a.open(page, `/sessions?range=1h&${a.A}`, { waitText: 'sessions' });
  await a.shot(page, 'ui-sessions-facets.png', { selector: '.card.filters' });
  const t = await page.evaluate(() => document.querySelector('.card.filters')?.innerText || '');
  a.check('UI: Device facet lists "bot"', /bot/i.test(t), { expected: 'bot', got: t.replace(/\s+/g, ' ').slice(0, 160) });
});
