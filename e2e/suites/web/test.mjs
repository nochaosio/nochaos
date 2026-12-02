import puppeteer from 'puppeteer-core';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../lib/oop.mjs';
import { DESKTOP_UA, MOBILE_UA, serveSite } from '../../lib/site.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('web').run(async (s) => {
  const c = await signIn(s);
  if (!c.me.modules.rum) { s.skip('frontend monitoring', 'module rum is off for this account'); return; }
  const key = await apiKey(s, c);
  const run = CFG.runId;
  const email = `visitor-${run}@example.com`;
  const replay = !!c.me.limits?.rum?.replay && c.me.modules.replay;

  // --- the SDK as served to customer pages, and the collector edge ------------------------
  const sdk = await fetch(`${CFG.url}/sdk/nochaos.js`);
  s.check('SDK served at /sdk/nochaos.js', sdk.ok && /javascript/.test(sdk.headers.get('content-type')) && (await sdk.text()).includes('Nochaos'), `HTTP ${sdk.status} ${sdk.headers.get('content-type')}`);
  s.check('SDK loadable from any origin (CORS *)', sdk.headers.get('access-control-allow-origin') === '*');
  const pre = await fetch(`${c.ingest}/v1/rum/events`, { method: 'OPTIONS', headers: { origin: 'https://shop.example.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,content-encoding' } });
  s.check('collector answers the CORS preflight', pre.status < 300 && /shop\.example\.com|\*/.test(pre.headers.get('access-control-allow-origin') || ''), `HTTP ${pre.status} ${pre.headers.get('access-control-allow-origin')}`);
  const nokey = await fetch(`${c.ingest}/v1/rum/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  s.check('collector refuses a request without key', nokey.status === 401, `HTTP ${nokey.status}`);

  // --- visitors -------------------------------------------------------------------------------
  const site = await serveSite(() => `<script src="${CFG.url}/sdk/nochaos.js"></script>
<script>window.rec = Nochaos.init({ endpoint: '${c.ingest}', apiKey: '${key.plain}', privacy: 'balanced', flushIntervalMs: 2000, attributes: { run: '${run}', release: '2026.10.e2e' } });</script>`);
  s.onCleanup(() => site.close());
  const visitor = async (label, ua, viewport, script) => {
    const b = await puppeteer.launch({ executablePath: CFG.chrome, headless: true, args: ['--no-sandbox', ...(ua ? [`--user-agent=${ua}`] : [])], defaultViewport: viewport });
    try {
      const p = await b.newPage();
      await p.goto(`${site.url}/shop?token=secret-${run}`, { waitUntil: 'networkidle2' });
      await sleep(1000);
      await script(p);
      const id = await p.evaluate(() => window.rec.sessionId);
      await p.evaluate(() => window.rec.stop());
      await sleep(1500);
      return id;
    } finally { await b.close(); }
  };
  const next = async (p) => { await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#next')]); await sleep(1200); };
  const ids = {};
  ids.desktop = await visitor('desktop', DESKTOP_UA, { width: 1366, height: 800 }, async (p) => {
    await p.type('#secret', '4111 1111 1111 1111');
    await p.click('#ok');
    for (let i = 0; i < 5; i++) await p.click('#dead', { delay: 20 });
    await p.click('#cerr');
    await p.click('#f404');
    await p.click('#boom');
    await p.evaluate((e) => window.rec.identify({ id: 'u-e2e', email: e, name: 'E2E Visitor' }), email);
    await sleep(1500);
    await next(p);
  });
  ids.mobile = await visitor('mobile', MOBILE_UA, { width: 390, height: 844, isMobile: true, hasTouch: true }, async (p) => {
    await p.tap('#ok');
    await next(p);
    // Page views are one per url within a session: a third, different url.
    await p.goto(`${site.url}/shop/thanks`, { waitUntil: 'networkidle2' });
    await sleep(1200);
  });
  ids.anon = await visitor('anonymous', DESKTOP_UA, { width: 1280, height: 800 }, async (p) => { await p.click('#ok'); await next(p); });
  ids.bot = await visitor('bot', null, { width: 1280, height: 800 }, async (p) => { await p.click('#ok'); });
  s.check('four visitors recorded a session id', Object.values(ids).every((x) => /^[0-9a-f-]{36}$/.test(x || '')), JSON.stringify(ids));

  // --- sessions -------------------------------------------------------------------------------
  const A = `attr.run=${run}`;
  const list = await until(async () => {
    const r = await c.get(`/api/sessions?range=1h&${A}&limit=50`);
    const ss = r.json?.sessions || [];
    return { done: ss.length >= 4 && ss.every((x) => x.status === 'closed'), ss, j: r.json };
  }, { timeout: 120000 });
  const by = Object.fromEntries((list.ss || []).map((x) => [x.session_id, x]));
  s.check('sessions: all four, closed', (list.ss || []).length === 4, `${list.ss?.length} · ${(list.ss || []).map((x) => x.status).join(',')}`);
  const d = by[ids.desktop] || {};
  s.check('desktop: identified user', d.user_email === email && d.user_id === 'u-e2e' && d.anonymous === false, `${d.user_email} ${d.user_id}`);
  s.check('desktop: Chrome on Linux, desktop', d.browser === 'Chrome' && d.os === 'Linux' && d.device_type === 'desktop', `${d.browser} / ${d.os} / ${d.device_type}`);
  s.check('desktop: errors (console, network, exception)', d.error_count >= 3, d.error_count);
  s.check('desktop: rage click detected', d.rage_click_count >= 1, d.rage_click_count);
  s.check('desktop: two pages, exit on checkout', d.page_count === 2 && /\/shop\/checkout$/.test(d.exit_url || ''), `${d.page_count} · ${d.exit_url}`);
  s.check('desktop: attributes from init', d.attributes?.release === '2026.10.e2e' && d.attributes?.run === run, JSON.stringify(d.attributes));
  const m = by[ids.mobile] || {};
  s.check('mobile: Safari on iOS, mobile, 3 pages', m.device_type === 'mobile' && /Safari/.test(m.browser) && /iOS/.test(m.os) && m.page_count === 3, `${m.browser} / ${m.os} / ${m.device_type} / ${m.page_count}`);
  s.check('anonymous visitor stays anonymous', by[ids.anon]?.anonymous === true, by[ids.anon]?.anonymous);
  s.check('headless Chromium classified as bot', by[ids.bot]?.device_type === 'bot', by[ids.bot]?.device_type);
  const fac = list.j?.facets || {};
  const fv = (f, v) => (fac[f] || []).find((x) => x.value === v)?.count || 0;
  s.check('facets: devices', fv('device_type', 'desktop') === 2 && fv('device_type', 'mobile') === 1 && fv('device_type', 'bot') === 1, JSON.stringify(fac.device_type));
  const byMail = await c.get(`/api/sessions?range=1h&q=${encodeURIComponent(email)}`);
  s.check('search: free text finds the user', (byMail.json?.sessions || []).length === 1 && byMail.json.sessions[0].session_id === ids.desktop, `${byMail.json?.sessions?.length}`);
  const errs = await c.get(`/api/sessions?range=1h&${A}&has_errors=true`);
  s.check('filter: has_errors', (errs.json?.sessions || []).some((x) => x.session_id === ids.desktop) && errs.json.sessions.every((x) => x.error_count > 0), `${errs.json?.sessions?.length}`);
  const rage = await c.get(`/api/sessions?range=1h&${A}&has_rage_clicks=true`);
  s.check('filter: has_rage_clicks', (rage.json?.sessions || []).length === 1, `${rage.json?.sessions?.length}`);
  const mob = await c.get(`/api/sessions?range=1h&${A}&device_type=mobile`);
  s.check('filter: device', (mob.json?.sessions || []).length === 1 && mob.json.sessions[0].session_id === ids.mobile, `${mob.json?.sessions?.length}`);
  const page1 = await c.get(`/api/sessions?range=1h&${A}&limit=2`);
  const page2 = page1.json?.next_cursor ? await c.get(`/api/sessions?range=1h&${A}&limit=2&cursor=${encodeURIComponent(page1.json.next_cursor)}`) : null;
  s.check('pagination by cursor', page1.json?.sessions?.length === 2 && page2?.json?.sessions?.length === 2 && !page2.json.sessions.some((x) => page1.json.sessions.some((y) => y.session_id === x.session_id)), `${page1.json?.sessions?.length} + ${page2?.json?.sessions?.length}`);

  const det = await c.get(`/api/sessions/${ids.desktop}`);
  const dj = JSON.stringify(det.json || {});
  s.check('session detail', det.status === 200 && dj.includes('/shop/checkout'), `HTTP ${det.status}`);
  s.check('query strings stripped from urls', !dj.includes(`secret-${run}`) && !JSON.stringify(list.ss).includes(`secret-${run}`));

  // --- web vitals ---------------------------------------------------------------------------------
  const ov = await until(async () => {
    const r = await c.get(`/api/rum/overview?range=1h&${A}`);
    return { done: r.json?.sessions >= 3, j: r.json };
  });
  s.check('overview: 3 sessions (bot left out)', ov.j?.sessions === 3, ov.j?.sessions);
  s.check('overview: 7 page views', ov.j?.page_views === 7, ov.j?.page_views);
  s.check('overview: 1 identified user, 1 rage session, >=1 error session', ov.j?.unique_users === 1 && ov.j?.rage_sessions === 1 && ov.j?.error_sessions >= 1, `${ov.j?.unique_users} / ${ov.j?.rage_sessions} / ${ov.j?.error_sessions}`);
  const withBots = await c.get(`/api/rum/overview?range=1h&${A}&bots=include`);
  s.check('overview with bots=include counts the bot', withBots.json?.sessions === 4, withBots.json?.sessions);
  const pages = (await c.get(`/api/rum/pages?range=1h&${A}`)).json?.pages || [];
  const pv = (suffix) => pages.find((x) => x.url.endsWith(suffix));
  s.check('pages: query string stripped, views per url (bot left out)', pv('/shop')?.views === 3 && pv('/shop/checkout')?.views === 3 && pv('/shop/thanks')?.views === 1, pages.map((x) => `${x.url.replace(site.url, '')}=${x.views}`).join(' '));
  const vit = (await c.get(`/api/rum/vitals?range=1h&${A}`)).json || {};
  const lcp = (vit.metrics || []).find((x) => x.name === 'LCP');
  s.check('vitals: LCP percentiles from the 7 page views', lcp && lcp.samples >= 5 && lcp.p50 <= lcp.p75 && lcp.p75 <= lcp.p95 && lcp.good + lcp.needs_improvement + lcp.poor === lcp.samples, JSON.stringify(lcp));
  s.check('vitals: TTFB and FCP reported', ['TTFB', 'FCP'].every((n) => (vit.metrics || []).some((x) => x.name === n && x.samples > 0)), (vit.metrics || []).map((x) => x.name).join(','));
  const top = (await c.get(`/api/rum/top?range=1h&dimension=device_type&${A}`)).json?.rows || [];
  s.check('breakdown by device (bot left out)', top.find((x) => x.value === 'desktop')?.sessions === 2 && top.find((x) => x.value === 'mobile')?.sessions === 1 && !top.some((x) => x.value === 'bot'), JSON.stringify(top));
  const at = await c.get(`/api/rum/attributes?range=1h`);
  s.check('attribute keys listed for filters', JSON.stringify(at.json || {}).includes('release'), JSON.stringify(at.json).slice(0, 120));
  const badDim = await c.get('/api/rum/top?range=1h&dimension=password');
  s.check('unknown breakdown dimension refused', badDim.status === 400, `HTTP ${badDim.status}`);

  const ar = { name: `web ${run} lcp`, kind: 'rum', op: '>', threshold: 1, window_s: 900, for_s: 0, severity: 'warning', environment: '', enabled: true, config: { metric: 'lcp_p75', url: `${site.url}/shop` } };
  const prev = await c.post('/api/alerts/preview', ar);
  s.check('Frontend alert preview (LCP p75 under the url prefix)', prev.status === 200 && prev.json?.value > 0, `value ${prev.json?.value} ${prev.json?.error || ''}`);
  const er = await c.post('/api/alerts/preview', { ...ar, config: { metric: 'rage_rate' } });
  s.check('Frontend alert preview (rage rate)', er.status === 200 && er.json?.value > 0 && er.json.value <= 1, `value ${er.json?.value} ${er.json?.error || ''}`);

  // --- replay ---------------------------------------------------------------------------------------
  if (replay) {
    const ev = await c.get(`/api/sessions/${ids.desktop}/events`);
    const lines = ev.text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    s.check('replay: recording streamed with a full snapshot', ev.status === 200 && lines.some((e) => e.type === 2), `HTTP ${ev.status} · ${lines.length} events`);
    s.check('replay: typed card number masked in the browser', !ev.text.includes('4111 1111'), 'not in the recording');
    const sh = await c.post(`/api/sessions/${ids.desktop}/share`, { expires_in: '1h' });
    const token = sh.json?.token || sh.json?.url?.split('/share/')[1];
    s.check('share link created', [200, 201].includes(sh.status) && token, `HTTP ${sh.status}`);
    const pub = await fetch(`${CFG.url}/api/public/sessions/${token}`);
    const pubJ = await pub.json().catch(() => ({}));
    s.check('public link opens without login, without the visitor identity', pub.status === 200 && !JSON.stringify(pubJ).includes(email), `HTTP ${pub.status}`);
    const linkId = sh.json?.id;
    if (linkId) {
      await c.del(`/api/sessions/${ids.desktop}/share/${linkId}`);
      s.check('revoked link stops working', (await fetch(`${CFG.url}/api/public/sessions/${token}`)).status === 404);
    }
  } else {
    s.skip('replay and share links', 'this account records signals only (replay off)');
    s.check('without replay nothing is stored', (by[ids.desktop]?.size_bytes || 0) === 0 && by[ids.desktop]?.replay === false, `${by[ids.desktop]?.size_bytes} bytes`);
  }

  // --- UI -----------------------------------------------------------------------------------------------
  const { visit } = await browser(s, c);
  await visit(`/rum?range=1h&attr.run=${run}`, { expect: ['LCP'] });
  await visit(`/sessions?range=1h&q=${encodeURIComponent(email)}`, { expect: [email] });
  await visit(`/sessions/${ids.desktop}`, { expect: [email], settle: 4000 });

  // --- LGPD: erasing the visitor removes their sessions ------------------------------------------------
  const erase = await c.post('/api/privacy/erase', { value: email });
  s.check('erasure request accepted', [200, 201, 202].includes(erase.status), `HTTP ${erase.status} ${erase.json?.error || ''}`);
  const gone = await until(async () => {
    const r = await c.get(`/api/sessions?range=1h&q=${encodeURIComponent(email)}`);
    return { done: (r.json?.sessions || []).length === 0 };
  }, { timeout: 180000, every: 5000 });
  s.check('erased visitor has no sessions left', gone.done);
  const others = await c.get(`/api/sessions?range=1h&${A}`);
  s.check('other visitors untouched', (others.json?.sessions || []).length === 3, `${others.json?.sessions?.length}`);
});
