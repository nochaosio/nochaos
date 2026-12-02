import { CFG, Suite, apiKey, ingest, ndjson, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('events').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  // Other suites of the same run send events too: a token of this suite only.
  const run = `ev-${CFG.runId}`;
  const t = (x) => `e2e.${run}.${x}`;
  const rows = [
    ...Array.from({ length: 10 }, (_, i) => ({ event_type: t('checkout.completed'), run, amount: 10 * (i + 1), items: i % 3 + 1, status: 'success', source: i < 6 ? 'web' : 'mobile', customer: { country: i < 4 ? 'BR' : 'US', tier: 'gold' } })),
    ...Array.from({ length: 6 }, (_, i) => ({ event_type: t('user.signup'), run, plan: i < 2 ? 'pro' : 'free', source: 'web', title: `signup ${i}` })),
    ...Array.from({ length: 4 }, (_, i) => ({ event_type: t('payment.failed'), run, status: 'error', source: 'mobile', message: `card declined ${i}`, amount: 99.9 })),
  ];
  // Conventional fallbacks: level -> status, service -> source (Datadog-style events).
  const alt = { event_type: t('deploy.finished'), run, level: 'WARNING', service: 'billing', message: 'deploy took 9 minutes' };
  const r = await ingest(c, key, 'events', ndjson([...rows, alt]));
  s.check('21 events accepted', r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 120)}`);
  const plain = await ingest(c, key, 'events', JSON.stringify({ event_type: t('single.json'), run }), { contentType: 'application/json' });
  s.check('a single JSON object with application/json accepted', plain.status === 200, `HTTP ${plain.status} ${plain.text.slice(0, 100)}`);
  const bad = await ingest(c, key, 'events', '{"event_type": "x", broken\n');
  s.check('malformed NDJSON refused', bad.status === 400, `HTTP ${bad.status} ${bad.text.slice(0, 100)}`);
  const noType = await ingest(c, key, 'events', ndjson([{ run, hello: 'world' }]));
  s.info('event without event_type', `HTTP ${noType.status} ${noType.text.slice(0, 100)}`);

  const q = (path, extra = '') => c.get(`${path}?range=15m&q=${encodeURIComponent(run)}${extra}`);
  // An event without event_type that was accepted is stored as "event": wait for it too.
  const want = 22 + (noType.status === 200 ? 1 : 0);
  const all = await until(async () => {
    const x = await q('/api/events/facets');
    return { done: Number(x.json?.total) >= want, x };
  });
  s.check('facets: total for the run (21 + 1 single)', Number(all.x?.json?.total) === want, all.x?.json?.total);
  const fac = all.x?.json || {};
  const val = (f, v) => Number((fac[f] || []).find((x) => x.value === v)?.n || 0);
  s.check('facets: by type', val('type', t('checkout.completed')) === 10 && val('type', t('user.signup')) === 6 && val('type', t('payment.failed')) === 4, JSON.stringify(fac.type));
  s.check('facets: by status', val('status', 'success') === 10 && val('status', 'error') === 4, JSON.stringify(fac.status));
  s.check('facets: by source', val('source', 'web') === 12 && val('source', 'mobile') === 8, JSON.stringify(fac.source));
  s.check('facets: by environment (from the key)', val('env', CFG.environment) >= 22, JSON.stringify(fac.env));

  const srch = await q('/api/events/search', `&type=${t('payment.failed')}`);
  s.check('search: type filter', Array.isArray(srch.json) && srch.json.length === 4 && srch.json.every((e) => e.status === 'error' && e.source === 'mobile'), `${srch.json?.length}`);
  s.check('search: title falls back to message', (srch.json || []).length === 4 && srch.json.every((e) => /card declined/.test(e.title)), srch.json?.[0]?.title);
  const co = await q('/api/events/search', `&type=${t('checkout.completed')}&limit=1`);
  s.check('search: title falls back to the event type', co.json?.[0]?.title === t('checkout.completed'), co.json?.[0]?.title);
  const dep = await q('/api/events/search', `&type=${t('deploy.finished')}`);
  s.check('search: status from level, source from service', dep.json?.[0]?.status === 'warning' && dep.json?.[0]?.source === 'billing', `${dep.json?.[0]?.status} / ${dep.json?.[0]?.source}`);
  s.check('search: body kept as JSON', (srch.json || []).every((e) => JSON.parse(typeof e.body === 'string' ? e.body : JSON.stringify(e.body)).amount === 99.9), String(srch.json?.[0]?.body).slice(0, 100));
  const st = await q('/api/events/search', '&status=success&source=mobile');
  s.check('search: status + source filters', st.json?.length === 4, `${st.json?.length} of 4`);
  const txt = await c.get(`/api/events/search?range=15m&q=${encodeURIComponent('card declined 2')}`);
  s.check('search: free text inside the body', (txt.json || []).filter((e) => e.event_type === t('payment.failed')).length === 1, `${txt.json?.length}`);
  const lim = await q('/api/events/search', '&limit=5');
  s.check('search: limit', lim.json?.length === 5, `${lim.json?.length}`);
  const newest = srch.json?.map((e) => e.ts) || [];
  s.check('search: newest first', newest.every((v, i) => i === 0 || newest[i - 1] >= v));

  const h = await q('/api/events/histogram');
  const lv = {};
  for (const b of h.json?.buckets || []) lv[b.level] = (lv[b.level] || 0) + Number(b.n);
  s.check('histogram: levels (success / error / warning / info)', lv.success === 10 && lv.error === 4 && lv.warning === 1 && (lv.info || 0) >= 7, JSON.stringify(lv));

  // --- SQL console -------------------------------------------------------------------
  const sql = (query) => c.post('/api/events/sql', { query });
  const agg = await sql(`SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = '${run}' GROUP BY event_type ORDER BY event_type`);
  const by = Object.fromEntries((agg.json?.rows || []).map((x) => [x.event_type, x]));
  s.check('SQL: aggregation over JSON fields', agg.status === 200 && Number(by[t('checkout.completed')]?.n) === 10 && Number(by[t('checkout.completed')]?.revenue) === 550, `HTTP ${agg.status} ${agg.json?.error || JSON.stringify(by[t('checkout.completed')])}`);
  s.check('SQL: payment.failed revenue 399.6', Math.abs(Number(by[t('payment.failed')]?.revenue) - 399.6) < 1e-6, by[t('payment.failed')]?.revenue);
  s.check('SQL: reports columns and stats', Array.isArray(agg.json?.columns) && agg.json.rows_read >= 0 && agg.json.elapsed_ms >= 0);
  const nested = await sql(`SELECT toString(body.customer.country) AS country, count() AS n FROM oop.events WHERE toString(body.run) = '${run}' AND event_type = '${t('checkout.completed')}' GROUP BY country ORDER BY country`);
  s.check('SQL: nested JSON paths', JSON.stringify(nested.json?.rows) === JSON.stringify([{ country: 'BR', n: '4' }, { country: 'US', n: '6' }]) || JSON.stringify(nested.json?.rows) === JSON.stringify([{ country: 'BR', n: 4 }, { country: 'US', n: 6 }]), JSON.stringify(nested.json?.rows || nested.json));
  const ins = await sql(`INSERT INTO oop.events (event_type) VALUES ('x')`);
  s.check('SQL: INSERT refused (read-only)', ins.status === 400, `HTTP ${ins.status} ${String(ins.json?.error).slice(0, 80)}`);
  const drop = await sql('DROP TABLE oop.events');
  s.check('SQL: DROP refused', drop.status === 400, `HTTP ${drop.status}`);
  const sys = await sql('SELECT name FROM system.users');
  s.check('SQL: system tables refused', sys.status === 400, `HTTP ${sys.status} ${String(sys.json?.error).slice(0, 80)}`);
  const big = await sql('SELECT number FROM numbers(100000)');
  s.check('SQL: result capped at 1000 rows and flagged', big.status === 200 && big.json?.rows?.length === 1000 && big.json?.truncated === true, `HTTP ${big.status} rows ${big.json?.rows?.length} truncated ${big.json?.truncated}`);
  const empty = await sql('   ');
  s.check('SQL: empty query refused', empty.status === 400);

  const { visit } = await browser(s, c);
  await visit(`/events?q=${encodeURIComponent(run)}&range=15m`, { expect: [t('checkout.completed'), 'card declined'] });
});
