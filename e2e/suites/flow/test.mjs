import { join } from 'node:path';
import { CFG, Suite, signIn, sleep, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

// Telemetry Flow (module flow, platform docs/flow.md): the lab in oop-flow,
// embedded at /flow and proxied by the API at /flow-lab/. The module is off
// by default; a read-only viewer may use it (the lab's routes are not /api/).

const shot = async (s, page, name) => {
  const file = join(s.dir, `${String(s.shots.length + 1).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  s.shots.push(file);
};

// The lab runs one computation at a time for everyone: retry while it is busy.
async function startCapture(c, body) {
  for (let i = 0; i < 20; i++) {
    const r = await c.post('/flow-lab/api/stream/start', body);
    if (r.status !== 429) return r;
    await sleep(3000);
  }
  return { status: 429, json: { error: 'engine busy for a minute' } };
}

// The canvas (or panels) frame once the lab answered its health check.
async function labFrame(page, part) {
  const r = await until(async () => {
    const f = page.frames().find((x) => x.url().includes(part));
    const ready = f && await f.$('#health-dot.ready').catch(() => null);
    return { done: !!ready, f };
  }, { timeout: 60000, every: 1000 });
  return r.f;
}

await new Suite('flow').run(async (s) => {
  const c = await signIn(s);
  if (c.me?.modules?.flow !== true) {
    const off = await c.get('/flow-lab/api/health');
    // Off: the API refuses (404) or, where the install does not route the lab
    // at all, the portal answers its own page; never the lab's JSON.
    const lab = off.status === 200 && off.json !== null;
    s.check('module.flow off for this account: /flow-lab/ does not reach the lab', !lab, `HTTP ${off.status} ${off.headers.get('content-type')}`);
    s.skip('telemetry flow', `module.flow is off for ${c.tenant}; turn the module on for the organization (flag module.flow)`);
    return;
  }
  s.check('module.flow on for this account', true, c.tenant);

  // A direct load (or F5) of /flow must reach the portal, not the lab proxy:
  // before platform PR #112 the edge sent /flow to the API and the page died on 401.
  const direct = await c.get('/flow');
  s.check('direct load of /flow serves the portal page', direct.status === 200 && /<div id="root"|<!doctype html/i.test(direct.text || ''), `HTTP ${direct.status} ${(direct.headers?.get('content-type') || '')}`);

  // --- API through the proxy -------------------------------------------------
  const health = await until(async () => {
    const r = await c.get('/flow-lab/api/health');
    return { done: r.status === 200, r };
  }, { timeout: 120000, every: 5000 });
  const h = health.r;
  s.check('lab health through the API', h?.status === 200 && h.json?.engine === 'Apache Flink', `HTTP ${h?.status} ${h?.json?.engine} ${h?.json?.version} role=${h?.json?.role}`);
  const ingest = await c.get('/flow-lab/api/ingest/status');
  s.check('the generator feeds the lab', ingest.status === 200 && Object.keys(ingest.json || {}).length > 0, JSON.stringify(ingest.json).slice(0, 160));

  const start = await startCapture(c, { source: 'otlp', env: 'prod', 'service.name': 'checkout-api', seconds: 5, lookback_seconds: 30, max_rows: 64 });
  s.check('capture starts', start.status === 202 && !!start.json?.id, `HTTP ${start.status} ${start.json?.error || start.json?.id || ''}`);
  let capture = null;
  if (start.json?.id) {
    const done = await until(async () => {
      const r = await c.get(`/flow-lab/api/stream/${start.json.id}`);
      return { done: ['completed', 'stopped', 'failed'].includes(r.json?.phase), j: r.json };
    }, { timeout: 90000, every: 1000 });
    capture = done.j;
    const rows = capture?.rows || [];
    s.check('capture returns rows', capture?.phase === 'completed' && rows.length > 0, `${capture?.phase} captured=${capture?.captured} matched=${capture?.matched} scanned=${capture?.scanned} ${capture?.error || ''}`);
    s.check('every row matches the filter (env prod, checkout-api)', rows.length > 0 && rows.every((r) => r.service === 'checkout-api' && r.environment === 'prod'), rows.slice(0, 2).map((r) => `${r.environment}/${r.service}`).join(' '));
  }
  if (capture?.capture_id) {
    const q = await c.post('/flow-lab/api/run', { capture_id: capture.capture_id, sql: 'SELECT service, signal, COUNT(*) AS n FROM telemetry GROUP BY service, signal' });
    const n = (q.json?.rows || []).reduce((sum, r) => sum + Number(r.n || 0), 0);
    s.check('Flink SQL over the capture returns output', q.status === 200 && n === capture.captured, `HTTP ${q.status} rows=${q.json?.rows?.length} total=${n} captured=${capture.captured} ${q.json?.error || ''}`);
    const bad = await c.post('/flow-lab/api/run', { capture_id: capture.capture_id, sql: 'SELEC nope' });
    s.check('invalid SQL answers 400 with a message', bad.status === 400 && (bad.json?.error || '').length > 0, `HTTP ${bad.status} ${(bad.json?.error || '').slice(0, 100)}`);
  }

  // Resource attributes only (no env, no service.name; platform #116): the generator's
  // 20 resources carry host.name lab-host-01..20, so lab-host-0* is exactly hosts 01-09,
  // and resource.<key> in the condition selects one host.
  const byResource = async (filter) => {
    const st = await startCapture(c, { source: 'otlp', seconds: 5, lookback_seconds: 30, max_rows: 2000, ...filter });
    if (!st.json?.id) return { error: `HTTP ${st.status} ${st.json?.error || ''}`, rows: [] };
    const d = await until(async () => {
      const r = await c.get(`/flow-lab/api/stream/${st.json.id}`);
      return { done: ['completed', 'stopped', 'failed'].includes(r.json?.phase), j: r.json };
    }, { timeout: 90000, every: 1000 });
    return d.j || { rows: [] };
  };
  const hostsOf = (rows) => [...new Set(rows.map((r) => r.resource?.['host.name']))].sort();
  const wild = await byResource({ resource: 'host.name=lab-host-0*' });
  const wh = hostsOf(wild.rows || []);
  s.check('resource attributes alone: host.name=lab-host-0* keeps hosts 01-09 only', wild.phase === 'completed' && wh.length > 0 && wh.every((h) => /^lab-host-0[1-9]$/.test(h)), `${wild.phase} matched=${wild.matched} hosts=${wh.join(' ')} ${wild.error || ''}`);
  const pair = await byResource({ resource: 'host.name=lab-host-01, service.namespace=flow-lab' });
  const ph = hostsOf(pair.rows || []);
  s.check('resource attributes: two pairs must both match', pair.phase === 'completed' && ph.length === 1 && ph[0] === 'lab-host-01', `matched=${pair.matched} hosts=${ph.join(' ')}`);
  const cond = await byResource({ where: "resource.host.name = 'lab-host-02'" });
  const ch = hostsOf(cond.rows || []);
  s.check("condition resource.host.name = 'lab-host-02'", cond.phase === 'completed' && ch.length === 1 && ch[0] === 'lab-host-02', `matched=${cond.matched} hosts=${ch.join(' ')}`);
  const badPair = await c.post('/flow-lab/api/stream/start', { source: 'otlp', seconds: 5, resource: 'nokey' });
  s.check('malformed resource attributes answer 400', badPair.status === 400, `HTTP ${badPair.status} ${badPair.json?.error || ''}`);

  // --- Portal ----------------------------------------------------------------
  const { page, state, visit } = await browser(s, c);
  const framing = [];
  page.on('response', (r) => { if (r.url().includes('/flow-lab/canvas')) framing.push(`${r.headers()['x-frame-options']} | ${r.headers()['content-security-policy']}`); });
  await visit('/', { label: 'main menu', shot: false });
  const entry = await page.$('nav a[href="/flow"], aside a[href="/flow"]') || await page.$('a[href="/flow"]');
  const entryText = entry ? await entry.evaluate((e) => e.textContent.trim()) : '';
  s.check('menu entry: Telemetry flow in the main menu', /telemetry flow/i.test(entryText), entryText || 'no link to /flow');

  for (const width of [1440, 390]) {
    const phone = width < 500;
    await page.setViewport({ width, height: phone ? 844 : 900, isMobile: phone, hasTouch: phone });
    await visit('/flow', { label: `flow ${width}px`, shot: false, settle: 1500 });
    const f = await labFrame(page, '/flow-lab/canvas');
    const boards = f ? (await f.$$('.node')).length : 0;
    s.check(`${width}px: canvas loads in the frame`, boards === 3, f ? `${boards} boards` : 'no frame or lab not ready');
    if (!f) continue;
    if (width === 1440) s.check('canvas framed only by the portal', framing.some((x) => /SAMEORIGIN/.test(x) && /frame-ancestors 'self'/.test(x)), framing[0] || 'no response seen');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const inner = await f.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    s.check(`${width}px: no horizontal scroll (page and frame)`, overflow <= 0 && inner <= 0, `page +${overflow}px, frame +${inner}px`);
    const lang = await f.evaluate(() => document.documentElement.lang);
    s.check(`${width}px: the lab speaks the portal's language`, lang === 'en', `lang=${lang}`);
    const font = await f.evaluate(() => Math.min(...[...document.querySelectorAll('button, input, select, label, .node-title')].filter((e) => e.offsetParent).map((e) => parseFloat(getComputedStyle(e).fontSize))));
    s.check(`${width}px: controls use readable fonts (>= 11 px)`, font >= 11, `${font}px`);
    await shot(s, page, `flow-canvas-${width}`);

    // The lab runs one job at a time (Server.java gate, 429 when taken); the
    // previous viewport's continuous run may still hold it, so wait for idle.
    const idle = await until(async () => {
      const r = await c.get('/flow-lab/api/health');
      return { done: r.status === 200 && r.json?.busy === false, busy: r.json?.busy };
    }, { timeout: 90000, every: 3000 });
    if (idle.busy) s.info(`${width}px: engine still busy after 90 s`, 'the capture below may get a 429');

    // Capture with the board's own button, then run the selected SQL.
    await f.$eval('#act-primary', (b) => b.scrollIntoView({ block: 'center' }));
    await f.click('#act-primary');
    const fed = await until(async () => {
      const n = (await f.$$('#feed .event')).length;
      return { done: n > 0, n };
    }, { timeout: 60000, every: 1000 });
    s.check(`${width}px: capture fills the input with events`, fed.n > 0, `${fed.n} events; ${await f.$eval('#f-status', (e) => e.textContent).catch(() => '')}`);
    await until(async () => ({ done: await f.$eval('#act-run', (b) => !b.disabled).catch(() => false) }), { timeout: 20000, every: 500 });
    await f.$eval('#act-run', (b) => b.scrollIntoView({ block: 'center' }));
    await f.click('#act-run');
    const out = await until(async () => {
      const n = (await f.$$('#out table tbody tr')).length;
      return { done: n > 0, n };
    }, { timeout: 60000, every: 1000 });
    s.check(`${width}px: SQL output shows rows`, out.n > 0, `${out.n} rows; ${await f.$eval('#q-status', (e) => e.textContent).catch(() => '')}`);
    await f.$eval('#node-out', (n) => n.scrollIntoView({ block: phone ? 'start' : 'center' })).catch(() => {});
    await shot(s, page, `flow-output-${width}`);
    s.check(`${width}px: no JavaScript errors`, state.errors.length === 0, state.errors.slice(0, 3).join(' | '));

    await visit('/flow?view=panels', { label: `flow panels ${width}px`, shot: false, settle: 1500 });
    const pf = await labFrame(page, 'view=panels');
    s.check(`${width}px: panel view loads`, !!pf, pf ? 'ready' : 'no frame or lab not ready');
    if (pf) {
      const o = await pf.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      s.check(`${width}px: panel view without horizontal scroll`, o <= 0, `+${o}px`);
    }
    await shot(s, page, `flow-panels-${width}`);
  }

  s.info('portal', CFG.url);
});
