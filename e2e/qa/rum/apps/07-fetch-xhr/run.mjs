// 07-fetch-xhr: network calls with a known outcome.
//   fetch: 200, 404 (url with ?token=), 500 (POST), slow 200, closed port (status 0), aborted (status 0)
//   XHR:   200, 503
// Expected (correct): network_errors = 5 (404, 500, refused, aborted, XHR 503);
// labels without query string; the backend receives traceparent (W3C) to correlate with APM.
import { App, uiEvidence, sleep } from '../../lib/harness.mjs';

await new App(import.meta.url, { title: 'fetch, XHR and trace propagation' }).main(async (a) => {
  const apiHits = [];
  await a.serve({
    routes: (req, res, url) => {
      if (!url.pathname.startsWith('/api/')) return false;
      apiHits.push({ path: url.pathname, method: req.method, traceparent: req.headers.traceparent || null, tracestate: req.headers.tracestate || null, baggage: req.headers.baggage || null });
      const code = { '/api/ok': 200, '/api/missing': 404, '/api/boom': 500, '/api/unavailable': 503 }[url.pathname] || 404;
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code }));
      return true;
    },
  });
  const v = await a.visitor({}, async (p) => {
    await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
    await sleep(800);
    for (const id of ['f200', 'f404', 'f500', 'fslow', 'frefused', 'fabort', 'x200', 'x503']) { await p.click(`#${id}`); await sleep(400); }
    await sleep(3500);
    const o = { ...(await a.oracle(p)), log: await p.$eval('#log', (e) => e.textContent) };
    await a.stop(p);
    return o;
  });
  a.note('oracle', v);
  a.note('backend_hits', apiHits);
  a.check('page made the 8 calls', v.log.trim().split('\n').length === 8, { expected: 8, got: v.log.trim().split('\n') });
  const list = await a.waitSessions(1);
  a.check('session recorded', list.ss?.length === 1, { expected: 1, got: list.ss?.length });
  await sleep(3000);
  const d = await a.session(v.sessionId);
  a.note('session_detail', { counters: d.counters, markers: d.markers });
  const net = (d.markers || []).filter((m) => m.type === 'network_error').map((m) => m.label);
  a.check('fetch 404 becomes network_error', net.some((l) => /^404 GET \/api\/missing/.test(l)), { expected: '404 GET /api/missing', got: net });
  a.check('fetch 500 (POST) becomes network_error', net.some((l) => /^500 POST \/api\/boom/.test(l)), { expected: '500 POST /api/boom', got: net });
  a.check('refused fetch (status 0) becomes network_error', net.some((l) => /^0 GET .*127\.0\.0\.1:9|^0 GET \/api$/.test(l)), { expected: '0 GET 127.0.0.1:9/api', got: net });
  a.check('aborted fetch (status 0) becomes network_error', net.filter((l) => /^0 GET \/api\/ok/.test(l)).length === 1, { expected: '0 GET /api/ok', got: net });
  a.check('XHR 503 becomes network_error', net.some((l) => /^503 GET \/api\/unavailable/.test(l)), { expected: '503 GET /api/unavailable', got: net, where: 'apps/sdk-browser/src/index.ts:281 (only window.fetch is instrumented)' });
  a.check('network_errors = 5', d.counters?.network_errors === 5, { expected: 5, got: d.counters?.network_errors });
  a.check('label without query string (token not indexed)', !JSON.stringify(d).includes('secret-qa-07'), { expected: 'no secret-qa-07', got: JSON.stringify(d).includes('secret-qa-07') ? 'token present' : 'ok' });
  a.check('SDK own requests do not show up', !net.some((l) => /\/v1\/rum\//.test(l)), { expected: 'no /v1/rum/', got: net.filter((l) => /\/v1\/rum\//.test(l)) });
  const withTp = apiHits.filter((h) => h.traceparent);
  a.check('backend receives traceparent (W3C) to correlate with APM', withTp.length > 0, { expected: 'traceparent on same-origin fetch/XHR', got: `${withTp.length}/${apiHits.length} calls with traceparent`, soft: true, where: 'apps/sdk-browser/src (no trace propagation support)' });
  await uiEvidence(a, { sessionId: v.sessionId, inspector: false });
  const page = await a.portal();
  await a.open(page, `/sessions/${v.sessionId}`, { settle: 3500 });
  await a.shotInspector(page, 'ui-session-markers.png', 'Markers');
  await a.shotInspector(page, 'ui-session-network.png', 'Network');
  const netTab = await page.evaluate(() => document.querySelector('.rp-inspector')?.innerText || '');
  a.check('Network tab lists the requests', /\/api\/missing/.test(netTab), { expected: 'requests', got: netTab.slice(0, 120), soft: true, where: 'apps/portal/src/pages/SessionReplay.jsx:110 (derived only from replay events)' });
});
