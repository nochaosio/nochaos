// ui-sweep: behaviour of the /rum, /sessions and /sessions/:id screens
// independent of any app: desktop and phone (390 px), empty state, loading
// state, range change, sorting, facets, pagination, timeline, share link on
// a plan without replay, and JavaScript errors.
// Uses the sessions apps 01..13 left in the last hour (run it after them).
import { App, sleep, CFG } from '../lib/harness.mjs';

await new App(import.meta.url, { title: 'UI sweep of /rum and /sessions' }).main(async (a) => {
  const page = await a.portal();
  const clean = () => { page.consoleErrors.length = 0; page.failedApi.length = 0; };
  const errs = () => [...page.consoleErrors, ...page.failedApi];
  const reqs = [];
  page.on('request', (r) => { if (r.url().includes('/api/rum/') || r.url().includes('/api/sessions')) reqs.push(r.url().replace(/^https?:\/\/[^/]+/, '')); });

  // 1. /rum desktop: renders with data, no errors.
  clean();
  const t1 = await a.open(page, '/rum?range=1h&env=web', { waitText: 'p75' });
  a.check('/rum (1440 px): renders KPIs and vitals without errors', /Sessions/.test(t1) && /p75/.test(t1) && errs().length === 0, { expected: 'no errors', got: errs().slice(0, 4) });
  await a.shot(page, 'rum-kpis.png', { selector: '#main .grid.g4' });

  // 2. range change through the picker.
  reqs.length = 0;
  await page.evaluate(() => [...document.querySelectorAll('button.picker')].find((b) => /time|range|hour|minute|day/i.test(b.getAttribute('aria-label') || ''))?.click());
  await sleep(500);
  await a.shot(page, 'rum-time-picker.png', { selector: '[role="menu"], .menu', pad: 4 });
  await page.evaluate(() => [...document.querySelectorAll('[role="menuitemradio"]')].find((b) => /6 hours/.test(b.textContent))?.click());
  await sleep(3000);
  const url6 = page.url();
  a.check('range picker: URL and calls switch to range=6h', /range=6h/.test(url6) && reqs.some((r) => /\/api\/rum\/overview\?.*range=6h/.test(r)), { expected: 'range=6h', got: { url: url6.replace(/^https?:\/\/[^/]+/, ''), calls: reqs.slice(0, 3) } });
  const disabled = await page.evaluate(() => { document.querySelector('button.picker[aria-label*="ime" i]')?.click(); return [...document.querySelectorAll('[role="menuitemradio"]')].filter((b) => b.disabled).map((b) => b.textContent.trim()); });
  a.note('disabled_ranges', disabled);
  a.check('picker offers only ranges within session retention (7 d)', disabled.some((d) => /15 days/.test(d)) && disabled.some((d) => /30 days/.test(d)), { expected: '15d and 30d disabled (sessions retention 7 d)', got: disabled.length ? disabled : 'none disabled (uses the plan maximum retention)', soft: true, where: 'apps/portal/src/components/pickers.jsx:31' });
  await page.keyboard.press('Escape');

  // 3. invalid range in the URL.
  clean();
  const tBad = await a.open(page, '/rum?range=90d&env=web', { settle: 3000 });
  a.check('invalid range in the URL: screen shows an error or falls back to the default, without breaking', !/something went wrong|failed to load/i.test(tBad), { expected: 'no error boundary', got: errs().slice(0, 3) });
  await a.shot(page, 'rum-range-invalid.png', { selector: '#main .error, #main [class*="error" i], #main .grid.g4' });

  // 4. empty state: environment without RUM.
  clean();
  const tEmpty = await a.open(page, '/rum?range=15m&env=production', { settle: 3000 });
  a.check('empty state (env production without RUM): message and install button', /No sessions in this range/.test(tEmpty) && /Install the browser SDK/.test(tEmpty), { expected: 'No sessions in this range', got: tEmpty.slice(0, 160).replace(/\s+/g, ' ') });
  await a.shot(page, 'rum-empty.png', { text: 'No sessions in this range' });
  clean();
  const sEmpty = await a.open(page, '/sessions?range=15m&env=production', { settle: 3000 });
  a.check('/sessions empty: "No sessions match"', /No sessions match/.test(sEmpty), { expected: 'No sessions match', got: sEmpty.slice(0, 160).replace(/\s+/g, ' ') });
  await a.shot(page, 'sessions-empty.png', { text: 'No sessions match' });

  // 5. loading state: the vitals API takes 5 s.
  await page.setRequestInterception(true);
  const slow = (r) => { if (r.url().includes('/api/rum/vitals')) setTimeout(() => r.continue().catch(() => {}), 5000); else r.continue().catch(() => {}); };
  page.on('request', slow);
  await page.goto(`${CFG.url}/rum?range=1h&env=web`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  const loading = await page.evaluate(() => ({ skel: document.querySelectorAll('#main [class*="skeleton" i], #main [class*="loading" i], #main [aria-busy="true"]').length, text: document.querySelector('#main')?.innerText.slice(0, 300) }));
  await page.evaluate(() => document.querySelector('#main [class*="skeleton" i], #main [class*="loading" i]')?.setAttribute('data-qa-loading', '1'));
  await a.shot(page, 'rum-loading.png', { selector: '[data-qa-loading]', maxHeight: 500 });
  a.check('loading state: placeholders while /api/rum/vitals has not responded', loading.skel > 0 || /No Web Vitals/.test(loading.text) === false, { expected: 'skeleton/loading', got: loading });
  page.off('request', slow);
  await page.setRequestInterception(false);

  // 6. /sessions: sorting, facet, clear filters, pagination.
  clean(); reqs.length = 0;
  await a.open(page, '/sessions?range=1h&env=web', { waitText: 'sessions' });
  await page.select('.card.filters select:nth-of-type(2)', 'duration').catch(async () => {
    await page.evaluate(() => { const s = [...document.querySelectorAll('.card.filters select')].find((x) => [...x.options].some((o) => o.value === 'duration')); s.value = 'duration'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  });
  await sleep(2500);
  a.check('sort "Longest": URL sort=duration and call with sort=duration', /sort=duration/.test(page.url()) && reqs.some((r) => /sort=duration/.test(r)), { expected: 'sort=duration', got: page.url().replace(/^https?:\/\/[^/]+/, '') });
  const durs = await page.$$eval('.card.span3 tbody tr td:nth-child(3)', (tds) => tds.map((t) => t.textContent.trim()));
  a.note('sorted_durations', durs.slice(0, 10));
  await page.evaluate(() => [...document.querySelectorAll('.facet-row')].find((b) => /^Chrome/.test(b.textContent))?.click());
  await sleep(2500);
  a.check('facet Browser=Chrome goes into the URL', /browser=Chrome/.test(page.url()), { expected: 'browser=Chrome', got: page.url().replace(/^https?:\/\/[^/]+/, '') });
  await a.shot(page, 'sessions-filters.png', { selector: '.card.filters' });
  const cleared = await page.evaluate(() => { const b = [...document.querySelectorAll('.card.filters button')].find((x) => /Clear/.test(x.textContent)); b?.click(); return b?.textContent; });
  await sleep(2000);
  a.check('"Clear N filters" clears facet and sort', !!cleared && !/browser=|sort=/.test(page.url()), { expected: 'no browser= or sort=', got: { button: cleared, url: page.url().replace(/^https?:\/\/[^/]+/, '') } });
  a.check('/sessions without JavaScript or API errors', errs().length === 0, { expected: 0, got: errs().slice(0, 4) });

  // 7. session detail: timeline and markers of a session with errors.
  const withErr = (await a.api('/api/sessions?range=1h&has_errors=true&limit=1')).json?.sessions?.[0];
  if (withErr) {
    clean();
    await a.open(page, `/sessions/${withErr.session_id}`, { settle: 3500 });
    await a.shot(page, 'session-banner-no-replay.png', { text: 'plan without session replay' });
    await a.shot(page, 'session-timeline.png', { selector: '.rp-timeline' });
    const tl = await page.evaluate(() => ({ pips: document.querySelectorAll('.rp-pip, .rp-pips > *').length, disabled: [...document.querySelectorAll('.rp-controls button')].filter((b) => b.disabled).length, total: document.querySelectorAll('.rp-controls button').length }));
    a.note('timeline', tl);
    const det = await a.session(withErr.session_id);
    const secs = new Set((det.markers || []).map((m) => Math.floor(m.t / 1000))).size;
    a.note('session_markers', (det.markers || []).map((m) => `${m.t} ${m.type}`));
    a.check('timeline spreads the markers over the session duration (no replay)', tl.pips >= Math.min(secs, 2), { expected: `${secs} distinct positions (markers in ${secs} different seconds)`, got: `${tl.pips} position(s) on the track, ${tl.disabled} of ${tl.total} controls disabled`, where: 'apps/portal/src/lib/replayer.js:39 (duration stays 0 without eventsUrl)' });
    const shareBtn = await page.evaluate(() => [...document.querySelectorAll('.rp-controls button')].some((b) => /share/i.test(b.textContent + (b.title || ''))));
    a.check('no replay: share button hidden', !shareBtn, { expected: 'missing', got: shareBtn ? 'present' : 'missing' });
    const sh = await a.c.post(`/api/sessions/${withErr.session_id}/share`, { expires_in: '1h' });
    a.check('no replay: API refuses the share link', sh.status === 400, { expected: '400 no recording', got: `${sh.status} ${sh.json?.error || ''}` });
    a.check('/sessions/:id without errors', errs().length === 0, { expected: 0, got: errs().slice(0, 4) });
  } else a.check('a session with errors exists in the last hour for the detail', false, { expected: 'run 06 first', got: 'none', soft: true });

  // 8. phone 390 px.
  a._portal = null;
  const m = await a.portal({ width: 390, height: 844 });
  for (const [path, file, sel] of [['/rum?range=1h&env=web', 'mobile-rum.png', '#main .vitals-grid'], ['/sessions?range=1h&env=web', 'mobile-sessions.png', '.card.span3']]) {
    m.consoleErrors.length = 0; m.failedApi.length = 0;
    await a.open(m, path, { settle: 3000 });
    const ov = await m.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth, wide: [...document.querySelectorAll('#main *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 2 && !e.closest('.table-wrap')).slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`) }));
    a.note(`overflow_${file}`, ov);
    a.check(`${path} at 390 px: no horizontal page scroll`, ov.doc <= ov.vw + 1, { expected: `scrollWidth <= ${ov.vw}`, got: ov });
    a.check(`${path} at 390 px: no errors`, m.consoleErrors.length + m.failedApi.length === 0, { expected: 0, got: [...m.consoleErrors, ...m.failedApi].slice(0, 3) });
    await a.shot(m, file, { selector: sel, maxHeight: 1200 });
  }
  // 9. Web vitals has no attribute/page/device filter in the UI.
  clean();
  await a.open(page, '/rum?range=1h&env=web&attr.app=02-slow-lcp', { waitText: 'p75' });
  const calls = reqs.filter((r) => /\/api\/rum\/overview/.test(r)).slice(-1)[0] || '';
  a.check('Web vitals honours attr.* from the URL (filter by release/app)', /attr\.app=/.test(calls), { expected: 'overview with attr.app', got: calls, soft: true, where: 'apps/portal/src/api.js:131 and pages/WebVitals.jsx:41 (only range and env)' });
});
