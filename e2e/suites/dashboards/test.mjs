// Native dashboards (main menu > Dashboards, platform docs/dashboards.md):
// the simple query language over logs and events with exact numbers, the
// dashboard API (CRUD, search, validation), with every
// panel answering, and the screens at desktop and phone width.
import { CFG, Client, Suite, apiKey, ingest, ndjson, otlpLogs, otlpTraces, randHex, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

const near = (a, b, tol = 1e-6) => Math.abs(Number(a) - b) <= tol * Math.max(1, Math.abs(b));

await new Suite('dashboards').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const run = `db${CFG.runId.slice(-6)}`;
  const type = (x) => `e2e.${run}.${x}`;
  const svc = `dash-${run}`;
  const oql = (query, range = '15m') => c.post('/api/query/oql', { query, range });

  // ---- data with known totals ------------------------------------------------
  const amounts = Array.from({ length: 10 }, (_, i) => 10 * (i + 1)); // 10..100, sum 550, avg 55
  const events = [
    ...amounts.map((amount, i) => ({ event_type: type('order'), amount, country: i < 4 ? 'BR' : 'US', order_id: `o-${i % 7}` })),
    ...Array.from({ length: 3 }, (_, i) => ({ event_type: type('refund'), amount: 5, country: 'BR', title: `refund ${i} TIMEOUT at bank` })),
  ];
  const ev = await ingest(c, key, 'events', ndjson(events));
  s.check('13 events accepted', ev.status === 200, `HTTP ${ev.status}`);
  const logs = [
    ...Array.from({ length: 6 }, (_, i) => ({ severity: 'ERROR', body: `payment ${run} failed: upstream timeout ${i}` })),
    ...Array.from({ length: 9 }, (_, i) => ({ severity: 'INFO', body: `request ${run} ok ${i}` })),
  ];
  const lg = await ingest(c, key, 'logs', otlpLogs({ 'service.name': svc }, logs));
  s.check('15 logs accepted', lg.status === 200, `HTTP ${lg.status}`);
  // 12 server spans: durations 100..1200 ms (sum 7800), 3 errors, 2 routes.
  const spans = Array.from({ length: 12 }, (_, i) => ({
    traceId: randHex(32), spanId: randHex(16), name: i % 2 ? 'GET /a' : 'POST /b', kind: 2, startMs: 60000 + i * 1000, durMs: 100 * (i + 1),
    error: i < 3, attrs: { 'http.route': i % 2 ? '/a' : '/b' },
  }));
  const tr = await ingest(c, key, 'traces', otlpTraces({ 'service.name': svc }, spans));
  s.check('12 spans accepted', tr.status === 200, `HTTP ${tr.status}`);

  // ---- the language over events ----------------------------------------------
  const evWhere = `type = '${type('order')}'`;
  const total = await until(async () => {
    const r = await oql(`count() FROM events WHERE ${evWhere}`);
    return { done: r.json?.rows?.[0]?.a0 === 10, r };
  });
  s.check('events: count() of the orders', total.r?.json?.rows?.[0]?.a0 === 10, JSON.stringify(total.r?.json?.rows || total.r?.json));
  s.check('events: answer carries the compiled SQL with bound values', /FROM oop\.events/.test(total.r?.json?.compiled || '') && !(total.r?.json?.compiled || '').includes(run), (total.r?.json?.compiled || '').slice(0, 120));
  // At most 4 aggregations per query (oql.MaxAggs): two queries.
  let r = await oql(`sum(amount) AS revenue, avg(amount), min(amount), max(amount) FROM events WHERE ${evWhere}`);
  const row = r.json?.rows?.[0] || {};
  const u = (await oql(`uniq(order_id) FROM events WHERE ${evWhere}`)).json?.rows?.[0]?.a0;
  s.check('events: sum 550, avg 55, min 10, max 100, uniq 7', near(row.a0, 550) && near(row.a1, 55) && near(row.a2, 10) && near(row.a3, 100) && u === 7, `${JSON.stringify(row)} uniq ${u}`);
  const five = await oql(`count(), sum(amount), avg(amount), min(amount), max(amount) FROM events`);
  s.check('a fifth aggregation is refused with the limit', five.status === 400 && /at most 4/.test(five.json?.error || ''), five.json?.error);
  s.check('events: AS names the column', r.json?.columns?.[0]?.label === 'revenue', JSON.stringify(r.json?.columns));
  r = await oql(`p50(amount), p95(amount) FROM events WHERE ${evWhere}`);
  s.check('events: p50 about 55, p95 about 95', Math.abs((r.json?.rows?.[0]?.a0 ?? 0) - 55) <= 6 && Math.abs((r.json?.rows?.[0]?.a1 ?? 0) - 95) <= 6, JSON.stringify(r.json?.rows));
  r = await oql(`count(), sum(amount) FROM events WHERE ${evWhere} BY country`);
  const by = Object.fromEntries((r.json?.rows || []).map((x) => [x.g0, [x.a0, x.a1]]));
  s.check('events: BY country, sorted by the first aggregation', JSON.stringify(by.US) === '[6,450]' && JSON.stringify(by.BR) === '[4,100]' && r.json?.rows?.[0]?.g0 === 'US', JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM events WHERE ${evWhere} AND amount >= 50 AND country IN ('US', 'BR')`);
  s.check('events: numeric comparison and IN (amount >= 50: 6)', r.json?.rows?.[0]?.a0 === 6, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM events WHERE type = '${type('refund')}' AND title ~ 'timeout'`);
  s.check('events: ~ contains, case-insensitive (3 refunds)', r.json?.rows?.[0]?.a0 === 3, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM events WHERE (type = '${type('order')}' OR type = '${type('refund')}') AND NOT country = 'US'`);
  s.check('events: OR, NOT and parentheses (BR: 4 orders + 3 refunds)', r.json?.rows?.[0]?.a0 === 7, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM events WHERE ${evWhere} BY country TIMESERIES 1m`);
  const pts = (r.json?.series || []).flatMap((x) => x.points.map((p) => p[1]));
  s.check('events: TIMESERIES returns series per group summing to 10', r.json?.kind === 'timeseries' && r.json?.series?.length === 2 && pts.reduce((a, b) => a + b, 0) === 10, `${r.json?.series?.length} series, sum ${pts.reduce((a, b) => a + b, 0)}`);
  r = await oql(`count() FROM events WHERE amount > 'x'`);
  s.check('a bad query answers 400 with the problem', r.status === 400 && /needs a number/.test(r.json?.error || ''), `HTTP ${r.status} ${r.json?.error}`);
  r = await oql(`count() FROM events WHERE title = "'; DROP TABLE oop.events --"`);
  s.check('an injection attempt is just a value (0 rows, table intact)', r.status === 200 && r.json?.rows?.[0]?.a0 === 0, `HTTP ${r.status} ${JSON.stringify(r.json?.rows)}`);

  // ---- the language over logs ------------------------------------------------
  const lw = await until(async () => {
    const x = await oql(`count() FROM logs WHERE service = '${svc}'`);
    return { done: Number(x.json?.rows?.[0]?.a0) === 15, x };
  });
  s.check('logs: count() of the service (15)', Number(lw.x?.json?.rows?.[0]?.a0) === 15, JSON.stringify(lw.x?.json?.rows || lw.x?.json));
  r = await oql(`count() FROM logs WHERE service = '${svc}' BY level`);
  const lv = Object.fromEntries((r.json?.rows || []).map((x) => [x.g0, x.a0]));
  s.check('logs: BY level (6 error, 9 info)', lv.error === 6 && lv.info === 9, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM logs WHERE service = '${svc}' AND message ~ 'TIMEOUT'`);
  s.check('logs: message contains, case-insensitive (6)', r.json?.rows?.[0]?.a0 === 6, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM logs WHERE service = '${svc}' AND level NOT IN ('error') TIMESERIES`);
  const lpts = (r.json?.series || []).flatMap((x) => x.points.map((p) => p[1]));
  s.check('logs: NOT IN and TIMESERIES (9 info over time)', r.json?.kind === 'timeseries' && lpts.reduce((a, b) => a + b, 0) === 9, `sum ${lpts.reduce((a, b) => a + b, 0)}`);

  // ---- spans, math, rate() and lists of rows (2026-11-22) --------------------
  const sp = await until(async () => {
    const x = await oql(`count() FROM spans WHERE service = '${svc}'`);
    return Number(x.json?.rows?.[0]?.a0) >= 12 ? x : null;
  }).catch(() => null);
  s.check('spans: count() of the service (12)', Number(sp?.json?.rows?.[0]?.a0) === 12, JSON.stringify(sp?.json?.rows || sp?.json));
  r = await oql(`count() AS n, sum(duration) AS total_ms, max(duration) FROM spans WHERE service = '${svc}'`);
  s.check('spans: duration is in milliseconds (sum 7800, max 1200)', near(r.json?.rows?.[0]?.a1, 7800, 1e-3) && near(r.json?.rows?.[0]?.a2, 1200, 1e-3), JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM spans WHERE service = '${svc}' AND error = true`);
  s.check('spans: error = true (3)', r.json?.rows?.[0]?.a0 === 3, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM spans WHERE service = '${svc}' AND duration > 600 AND kind = 'server'`);
  s.check('spans: duration > 600 ms and kind (6)', r.json?.rows?.[0]?.a0 === 6, JSON.stringify(r.json?.rows));
  r = await oql(`count() FROM spans WHERE service = '${svc}' BY http.route`);
  const routes = Object.fromEntries((r.json?.rows || []).map((x) => [x.g0, x.a0]));
  s.check('spans: BY a span attribute (6 and 6)', routes['/a'] === 6 && routes['/b'] === 6, JSON.stringify(r.json?.rows));
  r = await oql(`sum(duration) / count() AS avg_ms, (max(duration) - min(duration)) / 100 AS spread FROM spans WHERE service = '${svc}'`);
  const m = r.json?.rows?.[0] || {};
  s.check('math between aggregations (avg 650 ms, spread 11)', near(m.m0, 650, 1e-3) && near(m.m1, 11, 1e-3) && r.json?.columns?.[0]?.label === 'avg_ms', JSON.stringify(r.json?.rows || r.json));
  r = await oql(`sum(amount) / count() AS ticket FROM events WHERE ${evWhere} BY country`);
  const tk = Object.fromEntries((r.json?.rows || []).map((x) => [x.g0, x.m0]));
  s.check('math over events by country (US 75, BR 25)', near(tk.US, 75) && near(tk.BR, 25), JSON.stringify(r.json?.rows));
  r = await oql(`rate(count(), 1 minute) AS per_min FROM events WHERE ${evWhere}`, '1h');
  s.check('rate(count(), 1 minute) over 1 h (10 / 60)', near(r.json?.rows?.[0]?.m0, 10 / 60, 1e-6), JSON.stringify(r.json?.rows));
  r = await oql(`count() / 0 FROM events WHERE ${evWhere}`);
  s.check('division by zero leaves the cell empty', r.status === 200 && r.json?.rows?.[0]?.m0 === null, JSON.stringify(r.json?.rows));
  r = await oql(`name, duration, error FROM spans WHERE service = '${svc}' AND error = true LIMIT 5`);
  s.check('list of span rows (3 errors, newest first, ms)', r.json?.rows?.length === 3 && r.json.rows.every((x) => x.f2 === 'error' && x.f1 >= 100) && r.json.columns?.[0]?.kind === 'time', JSON.stringify(r.json?.rows || r.json).slice(0, 200));
  r = await oql(`* FROM logs WHERE service = '${svc}' AND message ~ 'timeout' LIMIT 50`);
  s.check('list of log rows with * (6 timeouts)', r.json?.rows?.length === 6 && r.json.columns.map((x) => x.label).join() === 'time,service,level,message', JSON.stringify(r.json?.columns));
  r = await oql(`message FROM logs BY service`);
  s.check('a list of rows takes no BY', r.status === 400, `HTTP ${r.status}`);

  // ---- dashboards API --------------------------------------------------------
  const title = `e2e ${run}`;
  const body = { title, tags: ['E2E', run], panels: [
    { title: 'Orders', source: 'events', viz: 'number', query: `count() FROM events WHERE ${evWhere}` },
    { title: 'Errors by level', source: 'logs', viz: 'area', width: 2, query: `count() FROM logs WHERE service = '${svc}' BY level TIMESERIES` },
    { title: 'Up', source: 'metrics', viz: 'line', query: 'sum(rate(oop_red_calls_total[5m]))' },
  ] };
  const cr = await c.post('/api/dashboards', body);
  const id = cr.json?.id;
  s.check('create a dashboard', cr.status === 201 && id && cr.json.panels.length === 3 && cr.json.tags[0] === 'e2e', `HTTP ${cr.status} ${cr.json?.error || ''}`);
  s.onCleanup(() => id && c.del(`/api/dashboards/${id}`));
  s.check('a repeated title is 409', (await c.post('/api/dashboards', body)).status === 409);
  const broken = await c.post('/api/dashboards', { title: `${title} broken`, panels: [{ source: 'logs', query: 'count() FROM nowhere' }] });
  s.check('a broken panel query is refused on save', broken.status === 400 && /FROM takes logs/.test(broken.json?.error || ''), broken.json?.error);
  const kinds = await c.post('/api/dashboards', { title: `Panel kinds ${Math.random().toString(36).slice(2, 8)}`, panels: [
    { title: 'Notes', source: 'text', viz: 'text', width: 3, text: '## Runbook' },
    { title: 'p95', source: 'spans', viz: 'gauge', width: 3, min: 0, max: 2000, query: `p95(duration) FROM spans WHERE service = '${svc}'`, thresholds: [{ value: 1000, color: 'crit' }] },
    { title: 'Routes', source: 'spans', viz: 'pie', width: 3, query: `count() FROM spans WHERE service = '${svc}' BY name` },
    { title: 'Errors', source: 'spans', viz: 'list', query: `name, duration FROM spans WHERE service = '${svc}' AND error = true` },
    { title: 'Ticket', source: 'events', viz: 'stacked', query: `sum(amount) / count() FROM events WHERE ${evWhere} TIMESERIES` },
  ] });
  s.check('new panel kinds are accepted (text, gauge, pie, list, bars over time, a third wide)', kinds.status === 201 && kinds.json?.panels?.[0]?.width === 3, `HTTP ${kinds.status} ${kinds.json?.error || ''}`);
  if (kinds.json?.id) await c.del(`/api/dashboards/${kinds.json.id}`);
  const badList = await c.post('/api/dashboards', { title: `${title} bad list`, panels: [{ source: 'logs', viz: 'list', query: 'count() FROM logs' }] });
  s.check('a list panel needs a list of rows', badList.status === 400, `HTTP ${badList.status}`);
  const list = await c.get(`/api/dashboards?q=${encodeURIComponent(run)}`);
  s.check('search by tag finds it with its sources', list.json?.length === 1 && list.json[0].panels === 3 && list.json[0].sources.join() === 'metrics,logs,events', JSON.stringify(list.json?.[0]));
  const up = await c.put(`/api/dashboards/${id}`, { ...body, description: 'edited', panels: body.panels.slice(0, 2) });
  s.check('update replaces the panels', up.status === 200 && up.json.panels.length === 2 && up.json.description === 'edited', `HTTP ${up.status}`);
  const anon = new Client('anon');
  s.check('without a session it cannot be read', (await anon.get(`/api/dashboards/${id}`)).status === 401);

  // ---- screens -----------------------------------------------------------------
  for (const [label, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
    const ui = await browser(s, c, { viewport });
    try {
      await ui.visit('/dashboards', { label: `${label} list`, expect: ['Dashboards', title] });
      const box = await ui.page.$('input[placeholder^="Search"]');
      if (box) {
        await box.type(run);
        await new Promise((ok) => setTimeout(ok, 400));
        const text = await ui.page.evaluate(() => document.querySelector('#main')?.innerText || document.body.innerText);
        s.check(`${label}: search narrows the list to the run's board`, text.includes(title) && !text.includes('Grafana dashboards\nRED by service'), '');
      }
      await ui.visit(`/dashboards/${id}`, { label: `${label} board`, expect: ['Orders', 'Errors by level'], settle: 5000 });
      const overflow = await ui.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      s.check(`${label}: no horizontal scroll`, overflow <= 0, `+${overflow}px`);
    } finally { await ui.b.close(); }
  }
});
