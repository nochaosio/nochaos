// 09-mobile-throttled: the same site seen by four devices.
//   iPhone (390x844, touch, Safari iOS UA), Android (412x915, touch, Chrome Android UA),
//   both with 4x slower CPU and a "slow 4G" network (150 ms RTT, 1.6 Mbit/s);
//   iPad (820x1180, Safari iPadOS UA) without throttling; desktop (1280x800) without throttling.
// Expected: device facets mobile 2 / tablet 1 / desktop 1, OS iOS/Android, recorded screen
// = viewport, phone TTFB and LCP much higher than desktop.
import { App, UA, compareVitals, uiEvidence, sleep } from '../../lib/harness.mjs';
import { noisePng } from '../../lib/png.mjs';

const HERO = noisePng(320, 150, 11); // ~140 KB: heavy on the slow network
const SLOW4G = { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const DEVICES = [
  { id: 'iphone', ua: UA.iphone, viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }, cpu: 4, network: SLOW4G, expect: { device_type: 'mobile', os: 'iOS' } },
  { id: 'android', ua: UA.android, viewport: { width: 412, height: 915, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 }, cpu: 4, network: SLOW4G, expect: { device_type: 'mobile', os: 'Android', browser: 'Chrome' } },
  { id: 'ipad', ua: UA.ipad, viewport: { width: 820, height: 1180, isMobile: true, hasTouch: true }, expect: { device_type: 'tablet' } },
  { id: 'desktop', ua: UA.windows, viewport: { width: 1280, height: 800 }, expect: { device_type: 'desktop', os: 'Windows', browser: 'Chrome' } },
];
await new App(import.meta.url, { title: 'Mobile with throttled CPU and network' }).main(async (a) => {
  await a.serve({ routes: (req, res, url) => { if (url.pathname !== '/hero.png') return false; res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(HERO); return true; } });
  const oracles = [];
  for (const dev of DEVICES) {
    oracles.push(await a.visitor({ ua: dev.ua, viewport: dev.viewport, cpu: dev.cpu, network: dev.network }, async (p) => {
      await p.goto(`${a.url}/`, { waitUntil: 'load', timeout: 60000 });
      await sleep(1500);
      if (dev.viewport.hasTouch) await p.tap('#menu'); else await p.click('#menu');
      await sleep(1500);
      const o = { ...(await a.oracle(p)), device: dev.id };
      await a.stop(p);
      await sleep(2500); // the slow network holds the last batch
      return o;
    }));
  }
  a.note('oracle', oracles);
  const list = await a.waitSessions(DEVICES.length);
  a.check('4 sessions', list.ss?.length === DEVICES.length, { expected: DEVICES.length, got: list.ss?.length });
  const by = Object.fromEntries((list.ss || []).map((s) => [s.session_id, s]));
  for (const [i, dev] of DEVICES.entries()) {
    const s = by[oracles[i].sessionId] || {};
    const got = { device_type: s.device_type, os: s.os, browser: s.browser };
    const ok = Object.entries(dev.expect).every(([k, v]) => got[k] === v);
    a.check(`${dev.id}: user agent classification`, ok, { expected: dev.expect, got });
    const d = await a.session(oracles[i].sessionId);
    a.check(`${dev.id}: recorded screen = viewport`, d.client?.screen?.width === dev.viewport.width, { expected: dev.viewport.width, got: d.client?.screen?.width });
    if (dev.viewport.hasTouch) a.check(`${dev.id}: tap counted as a click`, d.counters?.clicks >= 1, { expected: '>= 1', got: d.counters?.clicks });
  }
  await a.waitPageViews(DEVICES.length);
  const { perPage } = await compareVitals(a, oracles);
  const lcp = (id) => perPage[DEVICES.findIndex((d) => d.id === id)]?.LCP.sdk;
  const ttfb = (id) => perPage[DEVICES.findIndex((d) => d.id === id)]?.TTFB.sdk;
  a.check('LCP iPhone (slow 4G) > 3x LCP desktop', lcp('iphone') > 3 * lcp('desktop'), { expected: `> 3 × ${lcp('desktop')}`, got: lcp('iphone') });
  // Chromium does not apply the emulated latency to the document served on 127.0.0.1
  // (TTFB 2 ms in the oracle too): the effect of the 4x CPU shows up in FCP.
  const fcp = (id) => perPage[DEVICES.findIndex((d) => d.id === id)]?.FCP.sdk;
  a.check('FCP Android (CPU 4x) > FCP desktop', fcp('android') > fcp('desktop'), { expected: `> ${fcp('desktop')}`, got: fcp('android') });
  a.note('ttfb_per_device', Object.fromEntries(DEVICES.map((d) => [d.id, ttfb(d.id)])));
  a.check('stored vitals = measured (LCP, FCP, TTFB) on all devices', perPage.every((r) => ['LCP', 'FCP', 'TTFB'].every((m) => r[m].sdk === r[m].oracle)), { expected: perPage.map((r) => r.LCP.oracle), got: perPage.map((r) => r.LCP.sdk) });
  const top = async (dim) => (await a.api(`/api/rum/top?range=1h&dimension=${dim}&${a.A}`)).json?.rows || [];
  const dev = await top('device_type');
  a.note('api_top_device', dev);
  const n = (rows, v) => rows.find((r) => r.value === v)?.sessions || 0;
  a.check('breakdown device: mobile 2, tablet 1, desktop 1', n(dev, 'mobile') === 2 && n(dev, 'tablet') === 1 && n(dev, 'desktop') === 1, { expected: 'mobile 2, tablet 1, desktop 1', got: dev.map((r) => `${r.value} ${r.sessions}`) });
  const os = await top('os');
  a.note('api_top_os', os);
  a.check('breakdown OS: iOS 2 (iPhone and iPad), Android 1, Windows 1', n(os, 'iOS') === 2 && n(os, 'Android') === 1 && n(os, 'Windows') === 1, { expected: 'iOS 2, Android 1, Windows 1', got: os.map((r) => `${r.value} ${r.sessions}`) });
  const fac = (await a.api(`/api/sessions?range=1h&${a.A}`)).json?.facets || {};
  a.note('api_facets', fac);
  a.check('list facets: device mobile 2', (fac.device_type || []).find((f) => f.value === 'mobile')?.count === 2, { expected: 2, got: fac.device_type });
  const mob = (await a.api(`/api/sessions?range=1h&${a.A}&device_type=mobile`)).json || {};
  a.check('device_type=mobile filter', mob.sessions?.length === 2, { expected: 2, got: mob.sessions?.length });
  a.check('facet excludes its own dimension (device still lists all with the mobile filter)', (mob.facets?.device_type || []).length >= 3, { expected: '>= 3 values', got: mob.facets?.device_type });
  // There is no device filter on the Web vitals screen: vitals per device only in the API (?)
  const vm = (await a.api(`/api/rum/vitals?range=1h&${a.A}&device_type=mobile`)).json || {};
  a.check('Web vitals filterable by device (mobile vs desktop)', vm.page_views === 2, { expected: 'page_views 2 with device_type=mobile (or 400 for an unknown parameter)', got: `${vm.page_views} (parameter silently ignored)`, soft: true, where: 'apps/services/internal/api/rum.go:17 (rumWindow only reads range, env, attr.* and bots)' });
  await uiEvidence(a, { sessionId: oracles[0].sessionId });
  const page = await a.portal();
  await a.open(page, `/sessions?range=1h&${a.A}`, { waitText: 'sessions' });
  await a.shot(page, 'ui-sessions-facets.png', { selector: '.card.filters' });
});
