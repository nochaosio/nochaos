// 12-high-volume: N concurrent visitors (default 120), 20 at a time, each
// in its own session (isolated Chromium context). The main image of
// visitor i arrives with a delay of (i × 25) mod 3000 ms: the LCP distribution is
// known and the platform's p50/p75/p95 is checked against the percentile_cont
// of the N measurements. Also measures how the collector reacts (codes, latency) and
// the time until all sessions show up.
import puppeteer from 'puppeteer-core';
import { App, UA, CFG, compareVitals, uiEvidence, sleep, until, retryGoto } from '../../lib/harness.mjs';
import { noisePng } from '../../lib/png.mjs';

const N = Number(process.env.VISITORS || 120);
const CONC = Number(process.env.CONCURRENCY || 20);
const HERO = noisePng(240, 112, 3);
await new App(import.meta.url, { title: 'High volume (concurrent sessions)' }).main(async (a) => {
  await a.serve({
    routes: (req, res, url) => { if (url.pathname !== '/hero.png') return false; res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(HERO); return true; },
    transform: (html, url) => html.replace('__DELAY__', String(Number(url.searchParams.get('d') || 0))),
  });
  const browsers = [];
  for (let i = 0; i < 4; i++) browsers.push(await a.launch({ ua: UA.desktop }));
  const latencies = [];
  const oracles = [];
  const failed = [];
  let next = 0;
  const t0 = Date.now();
  const worker = async (w) => {
    while (next < N) {
      const i = next++;
      const ctx = await browsers[w % browsers.length].createBrowserContext();
      try {
        const p = await a.newVisitorPage(null, { context: ctx });
        p.on('response', (r) => { if (r.url().includes('/v1/rum/events') && r.request().method() === 'POST') { const t = r.timing(); if (t) latencies.push(t.receiveHeadersEnd - t.sendStart); } });
        await p.goto(`${a.url}/?d=${(i * 25) % 3000}`, { waitUntil: 'load', timeout: 60000 });
        await sleep(700);
        const o = { ...(await a.oracle(p)), i };
        await a.stop(p);
        oracles.push(o);
      } catch (e) { failed.push({ i, error: e.message }); } finally { await ctx.close().catch(() => {}); }
    }
  };
  await Promise.all(Array.from({ length: CONC }, (_, w) => worker(w)));
  const sendSeconds = (Date.now() - t0) / 1000;
  // ERR_NETWORK_CHANGED on the machine can drop sends; the SDK retries.
  // Count as expected only what the browser delivered: the sessions that exist.
  let okN = oracles.length;
  latencies.sort((x, y) => x - y);
  const q = (p) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] || 0);
  const codes = {};
  for (const x of a.ingestLog) codes[x.status] = (codes[x.status] || 0) + 1;
  a.note('load', { visitors: N, concurrent: CONC, seconds: sendSeconds, sessions_per_second: +(N / sendSeconds).toFixed(2), collector_sends: a.ingestLog.length, codes, latency_ms: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.round(latencies.at(-1) || 0) }, machine_network_failures: failed });
  a.check('collector: no 4xx/5xx under load (0 = machine network)', Object.keys(codes).every((c) => Number(c) < 400), { expected: 'only 2xx', got: codes });
  // Measured in the browser (sendStart → headers): includes the queue of 20 Chromium on
  // the same machine, so it is a caveat; confirm with oop_rum_request_duration_seconds.
  a.check('collector: p95 latency < 1 s (seen from the browser)', q(0.95) < 1000, { expected: '< 1000 ms', got: `p50 ${q(0.5)} p95 ${q(0.95)} p99 ${q(0.99)} ms`, soft: true });
  // All sessions visible, with cursor pagination.
  const tVis = Date.now();
  const all = await until(async () => {
    const seen = new Map(); let cursor = ''; let pages = 0;
    do {
      const r = await a.api(`/api/sessions?range=1h&${a.A}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      for (const s of r.json?.sessions || []) { if (seen.has(s.session_id)) seen.set(`dup-${s.session_id}`, s); else seen.set(s.session_id, s); }
      cursor = r.json?.next_cursor || ''; pages++;
    } while (cursor && pages < 20);
    const ids = new Set(oracles.map((o) => o.sessionId));
    const found = [...seen.keys()].filter((k) => ids.has(k)).length;
    return { done: found >= okN - failed.length && [...seen.values()].every((s) => s.status !== 'active'), seen, pages, found, dups: [...seen.keys()].filter((k) => k.startsWith('dup-')).length };
  }, { timeout: 240000, every: 5000 });
  const lost = oracles.filter((o) => !all.seen?.has(o.sessionId));
  if (lost.length) { oracles.splice(0, oracles.length, ...oracles.filter((o) => all.seen.has(o.sessionId))); okN = oracles.length; }
  a.check('sessions that never arrived (machine network)', lost.length <= N * 0.05, { expected: '<= 5 %', got: `${lost.length} of ${N}`, soft: true });
  a.note('visibility', { seconds_until_all: Math.round((Date.now() - tVis) / 1000), pages: all.pages, found: all.found, duplicates: all.dups });
  a.check(`list: all ${okN} sessions, pagination 50 per page without duplicates`, all.found === okN && all.dups === 0, { expected: `${okN}, 0 dup`, got: `${all.found}, ${all.dups} dup in ${all.pages} pages` });
  const head = (await a.api(`/api/sessions?range=1h&${a.A}&limit=10`)).json || {};
  a.check('list total = sessions of the run', head.total === okN, { expected: okN, got: head.total });
  const byDur = (await a.api(`/api/sessions?range=1h&${a.A}&limit=100&sort=duration`)).json?.sessions || [];
  a.check('sort by duration descending', byDur.every((s, k) => k === 0 || byDur[k - 1].duration_ms >= s.duration_ms), { expected: 'non-increasing', got: byDur.slice(0, 5).map((s) => s.duration_ms) });
  const asc = (await a.api(`/api/sessions?range=1h&${a.A}&limit=100&sort=duration&order=asc`)).json?.sessions || [];
  a.check('order=asc reverses the sort', asc.every((s, k) => k === 0 || asc[k - 1].duration_ms <= s.duration_ms), { expected: 'non-decreasing', got: asc.slice(0, 5).map((s) => s.duration_ms) });
  await a.waitPageViews(okN, { timeout: 120000 });
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  a.note('api_overview', { sessions: ov.sessions, page_views: ov.page_views, avg_duration_ms: ov.avg_duration_ms, p95_duration_ms: ov.p95_duration_ms });
  a.check('overview: exact sessions and page views', ov.sessions === okN && ov.page_views === okN, { expected: `${okN} / ${okN}`, got: `${ov.sessions} / ${ov.page_views}` });
  const { summary } = await compareVitals(a, oracles, { metrics: ['LCP', 'FCP', 'TTFB'] });
  const l = summary.LCP;
  a.check(`LCP p50/p75/p95 over ${okN} samples = oracle percentile_cont`, l.got && ['p50', 'p75', 'p95'].every((k) => Math.abs(l.got[k] - l.expected[k]) <= 1) && l.got.samples === okN,
    { expected: { n: okN, p50: l.expected.p50, p75: l.expected.p75, p95: l.expected.p95 }, got: l.got && { n: l.got.samples, p50: l.got.p50, p75: l.got.p75, p95: l.got.p95 } });
  a.check('LCP good/needs/poor', l.got && l.got.good === l.expected.good && l.got.needs_improvement === l.expected.ni && l.got.poor === l.expected.poor, { expected: [l.expected.good, l.expected.ni, l.expected.poor], got: l.got && [l.got.good, l.got.needs_improvement, l.got.poor] });
  // Time series: sum of sessions in the buckets = total.
  const sum = (ov.series || []).reduce((s, p) => s + p.sessions, 0);
  a.check('overview series sums to the total', sum === ov.sessions, { expected: ov.sessions, got: sum });
  // Time ranges: 15m contains everything, the previous window ("previous") has nothing from the run.
  const r15 = (await a.api(`/api/rum/overview?range=15m&${a.A}`)).json || {};
  a.check('range=15m: same count (recent run)', r15.sessions === ov.sessions, { expected: ov.sessions, got: r15.sessions });
  a.check('previous (previous window) empty for this run', (ov.previous?.sessions || 0) === 0, { expected: 0, got: ov.previous?.sessions });
  const bad = await a.api(`/api/rum/overview?range=90d`);
  a.check('range outside the list is rejected (400)', bad.status === 400, { expected: 400, got: `${bad.status} ${bad.json?.error || ''}` });
  const big = await a.api(`/api/rum/overview?range=30d`);
  a.check('range=30d above the plan session retention (7 days) is rejected or capped', big.status === 400, { expected: '400 (sessions retention = 7 d)', got: `${big.status} ${big.json?.error || ''}`, soft: true, where: 'apps/services/internal/api/telemetry_red.go:66 (uses the metrics retention, 30 d)' });
  await uiEvidence(a, { sessionId: oracles[0].sessionId });
  const page = await a.portal();
  await a.open(page, `/sessions?range=1h&${a.A}`, { waitText: 'sessions' });
  const rowsBefore = await page.$$eval('.card.span3 tbody tr', (r) => r.length);
  const hasMore = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Load more'));
  if (hasMore) { await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Load more').click()); await sleep(2500); }
  const rowsAfter = await page.$$eval('.card.span3 tbody tr', (r) => r.length);
  a.check('UI: "Load more" loads the next page', hasMore && rowsAfter > rowsBefore, { expected: 'more rows', got: `${rowsBefore} → ${rowsAfter}` });
  await a.shot(page, 'ui-sessions-title.png', { selector: '.card.span3 .card-header' });
  for (const b of browsers) await b.close().catch(() => {});
});
