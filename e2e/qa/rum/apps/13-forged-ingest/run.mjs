// 13-forged-ingest: what someone who copies the public key from the snippet
// (view-source of any customer site) can write, without a browser.
// Everything tagged with the run's attr.run, so other accounts/screens stay clean.
// Not a load test: few requests, all documented.
import { randomUUID } from 'node:crypto';
import { App, sleep } from '../../lib/harness.mjs';

const DAY = 86400000;
await new App(import.meta.url, { title: 'Forged ingest with the browser key' }).main(async (a) => {
  const send = async (body, { origin = 'https://evil.example', path = '/v1/rum/events', ua = 'curl/8' } = {}) => {
    const r = await fetch(`${a.ingest}${path}`, { method: 'POST', headers: { authorization: `Bearer ${a.key}`, 'content-type': 'application/json', origin, 'user-agent': ua }, body: JSON.stringify(body) });
    return { status: r.status, cors: r.headers.get('access-control-allow-origin'), text: (await r.text()).slice(0, 200) };
  };
  const batch = (sid, ts, { vitals, meta = {}, markers, url = 'https://loja-vitima.example/checkout' } = {}) => ({
    session_id: sid, seq: 1,
    events: [
      { type: 4, timestamp: ts, data: { href: url, width: 1280, height: 800 } },
      { type: 2, timestamp: ts + 1, data: { node: { type: 0, childNodes: [], id: 1 }, initialOffset: { left: 0, top: 0 } } },
      ...(vitals ? [{ type: 5, timestamp: ts + 2, data: { tag: 'nochaos/web-vitals@1', payload: { url, final: true, metrics: vitals } } }] : []),
    ],
    meta: { sdk: 'nochaos-browser', sdk_version: '1.0.0', client: { user_agent: UA_CHROME, screen: { width: 1280, height: 800 }, language: 'pt-BR', timezone: 'America/Sao_Paulo' }, entry_url: url, attributes: { run: a.run, app: a.name }, ...meta },
    ...(markers ? { markers } : {}),
  });
  const UA_CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
  const now = Date.now();
  const ids = { recent: randomUUID(), past: randomUUID(), future: randomUUID(), poison: randomUUID(), spoof: randomUUID(), xss: randomUUID(), attrs: randomUUID() };
  const res = {};
  // CORS: a preflight from any origin is accepted.
  const pre = await fetch(`${a.ingest}/v1/rum/events`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
  res.preflight = { status: pre.status, allow: pre.headers.get('access-control-allow-origin') };
  a.check('CORS: preflight from any origin is accepted (by design, issue #26)', ['*', 'https://evil.example'].includes(res.preflight.allow), { expected: '* or the echoed origin', got: res.preflight });
  res.recent = await send(batch(ids.recent, now - 3.5 * 3600000, { vitals: [{ name: 'LCP', value: 1200 }] }));
  res.past = await send(batch(ids.past, now - 3 * DAY, { vitals: [{ name: 'LCP', value: 1200 }] }));
  res.future = await send(batch(ids.future, now + 365 * DAY, { vitals: [{ name: 'LCP', value: 1200 }] }));
  res.poison = await send(batch(ids.poison, now - 1000, { vitals: [{ name: 'LCP', value: 599000 }, { name: 'CLS', value: 50 }, { name: 'INP', value: 599000 }] }));
  res.spoof = await send(batch(ids.spoof, now - 1000, { meta: { user: { email: 'ceo@loja-vitima.example', id: 'admin', name: 'CEO' } } }));
  res.xss = await send(batch(ids.xss, now - 1000, { markers: [{ t: 10, type: 'error', label: '<img src=x onerror="window.__xss=1">QA-XSS' }, { t: 20, type: 'custom', label: 'javascript:alert(1)' }] }));
  const forty = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${String(i).padStart(2, '0')}`, 'v'.repeat(400)]));
  res.attrs = await send(batch(ids.attrs, now - 1000, { meta: { attributes: { ...forty, run: a.run, app: a.name } } }));
  res.traces = await send({ resourceSpans: [] }, { path: '/v1/traces' });
  res.logs = await send({ resourceLogs: [] }, { path: '/v1/logs' });
  a.note('responses', res);
  a.check('batch dated 3.5 h ago (within max_session_hours = 4 h) accepted', res.recent.status < 300, { expected: '202 (document)', got: res.recent.status });
  a.check('batch dated 3 days ago rejected', res.past.status === 409, { expected: '409 session is already closed', got: `${res.past.status} ${res.past.text}` });
  a.check('batch dated 1 year in the future should be rejected', res.future.status >= 400, { expected: '4xx (client clock outside any window)', got: res.future.status, where: 'apps/services/internal/collector/service.go:302 (started_at = 1st timestamp of the batch, no limit)' });
  a.check('absurd vitals (CLS 50) should be rejected', res.poison.status >= 400, { expected: 'CLS 50 discarded', got: res.poison.status, soft: true });
  a.check('browser key accepts only /v1/rum (traces)', res.traces.status === 401 || res.traces.status === 403, { expected: '401/403', got: res.traces.status, soft: true, where: 'issue #26' });
  await sleep(4000);
  const ss = (await a.api(`/api/sessions?range=7d&${a.A}&limit=100`)).json?.sessions || [];
  const has = (id, list = ss) => list.some((s) => s.session_id === id);
  a.note('sessions_7d', ss.map((s) => ({ id: s.session_id.slice(0, 8), started_at: s.started_at, status: s.status })));
  const day = (await a.api(`/api/sessions?range=24h&${a.A}&limit=100`)).json?.sessions || [];
  a.check('rejected batch (409) leaves no session in the index', !has(ids.past), { expected: 'absent', got: has(ids.past) ? `listed in 7d with started_at ${ss.find((x) => x.session_id === ids.past)?.started_at}` : 'absent', where: 'apps/services/internal/collector/service.go:187-206 (resolve creates the session before the age check)' });
  a.check('session from 3.5 h ago shows up in 24h (client date wins)', has(ids.recent, day), { expected: 'document', got: has(ids.recent, day) });
  const fut = await a.api(`/api/sessions/${ids.future}`);
  a.check('future session: invisible in every list but stored', fut.status === 404 || has(ids.future), { expected: 'not stored', got: `GET ${fut.status} status=${fut.json?.status} started_at=${fut.json?.started_at} listed=${has(ids.future)}`, where: 'apps/services/internal/collector/service.go:302' });
  const p = await a.session(ids.poison);
  a.note('poisoned_vitals', p?.page_views);
  const cls = p?.page_views?.[0]?.vitals?.cls;
  a.check('CLS above any real value (50) does not enter the p75', cls == null || cls <= 10, { expected: 'discarded (no cap for CLS)', got: cls, where: 'apps/services/internal/rum/events.go:280 (cap only for ms metrics)' });
  const vit = (await a.api(`/api/rum/vitals?range=1h&${a.A}`)).json || {};
  a.note('api_vitals', vit.metrics);
  const sp = await a.session(ids.spoof);
  a.check('identity declared by the client is accepted without proof (ceo@...)', sp?.user?.email === 'ceo@loja-vitima.example', { expected: 'document', got: sp?.user });
  const at = await a.session(ids.attrs);
  a.check('attributes capped at 32 keys and 256 characters', Object.keys(at?.attributes || {}).length <= 32 && Object.values(at?.attributes || {}).every((v) => v.length <= 256), { expected: '<= 32, <= 256', got: `${Object.keys(at?.attributes || {}).length} keys, longest ${Math.max(0, ...Object.values(at?.attributes || {}).map((v) => v.length))}` });
  a.check('run/app attributes kept even with 42 keys', at?.attributes?.run === a.run, { expected: a.run, got: at?.attributes?.run ?? 'discarded (cut in alphabetical order)' , soft: true });
  // XSS: is the marker label rendered as text?
  const page = await a.portal();
  let dialog = null;
  page.on('dialog', async (d) => { dialog = d.message(); await d.dismiss(); });
  await a.open(page, `/sessions/${ids.xss}`, { settle: 3000 });
  await a.shotInspector(page, 'ui-xss-markers.png', 'Markers');
  const xss = await page.evaluate(() => ({ flag: window.__xss || 0, imgs: document.querySelectorAll('.rp-inspector img').length, text: document.querySelector('.rp-inspector')?.innerText || '' }));
  a.check('UI: marker label with HTML is shown as text (no XSS)', !xss.flag && !dialog && xss.imgs === 0 && /QA-XSS/.test(xss.text), { expected: 'literal text', got: { flag: xss.flag, dialog, imgs: xss.imgs } });
  await a.open(page, `/sessions?range=1h&${a.A}`, { waitText: 'sessions' });
  await a.shotRows(page, 'ui-spoofed-identity.png', { text: 'ceo@loja-vitima.example' });
  // Cleanup: identifies every forged session with an e-mail of the run
  // (POST /v1/rum/identify) and deletes them through the LGPD erasure; nothing stays in the tenant.
  const email = `forged-cleanup-${a.run}@qa.example`;
  const all = new Set([...Object.values(ids), ...ss.map((x) => x.session_id)]);
  for (const id of all) await fetch(`${a.ingest}/v1/rum/identify`, { method: 'POST', headers: { authorization: `Bearer ${a.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ session_id: id, user: { email } }) });
  const e1 = await a.c.post('/api/privacy/erase', { value: email });
  const e2 = await a.c.post('/api/privacy/erase', { value: 'ceo@loja-vitima.example' });
  const left = (await a.api(`/api/sessions?range=7d&${a.A}&limit=100`)).json?.sessions || [];
  a.note('cleanup', { erase: [e1.status, e1.json?.detail, e2.status, e2.json?.detail], remaining: left.length });
  a.check('cleanup: no forged session left in the tenant', left.length === 0 && (await a.api(`/api/sessions/${ids.future}`)).status === 404, { expected: 0, got: left.length });
});
