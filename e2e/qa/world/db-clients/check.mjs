// DB clients scenario: exact Postgres and Redis client spans with semantic conventions.
import { login, suite, poll, red, traces, trace, spanTag, shots } from '../lib/world.mjs';

const run = process.env.RUN_ID;
const svc = `tw-db-${run}`;
const s = suite('db-clients');
await s.run(async () => {
  const c = await login();
  const r = await poll(() => red(c, svc), (x) => x?.requests >= 13, { timeout: 240000 });
  s.check('RED: 13 requests, 1 error', r?.requests === 13 && r?.errors === 1, JSON.stringify(r && { r: r.requests, e: r.errors }));
  const list = await poll(() => traces(c, `service=${encodeURIComponent(svc)}`), (l) => l.length >= 13, { timeout: 90000 });
  s.check('traces: 13', list.length === 13, list.length);
  const spans = (await Promise.all(list.map((t) => trace(c, t.trace_id)))).flatMap((t) => t?.spans || []);
  const sys = (x) => spanTag(x, 'db.system') || spanTag(x, 'db.system.name');
  const stmt = (x) => spanTag(x, 'db.statement') || spanTag(x, 'db.query.text') || '';
  const pg = spans.filter((x) => sys(x) === 'postgresql'), rd = spans.filter((x) => sys(x) === 'redis');
  s.check('postgres: 5 client spans (4 cache misses + 1 failing report)', pg.length === 5, pg.length);
  s.check('postgres: spans are CLIENT with the SQL text and db name', pg.length > 0 && pg.every((x) => spanTag(x, 'span.kind') === 'client' && /SELECT/.test(stmt(x)) && (spanTag(x, 'db.name') || spanTag(x, 'db.namespace')) === 'shop'), pg[0] && `${pg[0].operationName} | ${stmt(pg[0])}`);
  s.check('postgres: the failing query span is an error', pg.filter((x) => spanTag(x, 'error') === 'true').length === 1);
  const gets = rd.filter((x) => /^GET/.test(x.operationName) || /^GET/.test(stmt(x))), sets = rd.filter((x) => /^SET/.test(x.operationName) || /^SET/.test(stmt(x)));
  s.check('redis: 12 GET + 4 SET spans (8 hits, 4 misses)', gets.length === 12 && sets.length === 4 && rd.length === 16, `GET ${gets.length} SET ${sets.length} total ${rd.length}`);
  const miss = await trace(c, list.find((t) => t.spans === 4)?.trace_id);
  s.check('a cache-miss trace: server -> redis GET, postgres SELECT, redis SET', miss && (miss.spans || []).length === 4, (miss?.spans || []).map((x) => `${sys(x) || 'app'}:${x.operationName}`).join(' | '));
  s.check('span counts per trace: 4 misses x4, 8 hits x2, 1 report x2', JSON.stringify(list.map((t) => t.spans).sort()) === JSON.stringify([...Array(4).fill(4), ...Array(9).fill(2)].sort()), JSON.stringify(list.map((t) => t.spans).sort()));
  const eg = await poll(async () => [].concat((await c.get('/api/errors?range=1h')).json || []).filter((g) => g.service === svc), (g) => g.length > 0, { timeout: 120000 });
  s.check('error group: UndefinedTable x1 (one failure; exception recorded on the DB span and the SERVER span counts twice: platform #64)', eg.length === 1 && /UndefinedTable/.test(eg[0].type) && eg[0].in_range === 1, eg.map((g) => `${g.type} ${g.operation} x${g.in_range}`).join('; '));
  const edges = await poll(async () => ((await c.get('/api/servicegraph?range=15m')).json?.edges || []).filter((e) => e.source === svc), (e) => e.length >= 2 && e.reduce((a, x) => a + x.calls, 0) >= 21, { timeout: 240000, every: 10000 });
  const byT = Object.fromEntries(edges.map((e) => [`${e.target}(${e.connection_type})`, `${e.calls}/${e.errors}`]));
  s.check('service graph: database edges postgres 5 calls / 1 error, redis 16 / 0', edges.length === 2 && edges.some((e) => /postgres/.test(e.target) && e.calls === 5 && e.errors === 1) && edges.some((e) => /redis/.test(e.target) && e.calls === 16 && e.errors === 0), JSON.stringify(byT));
  await shots(c, 'db-clients', [
    { path: `/traces/${list.find((t) => t.spans === 4)?.trace_id}?range=15m`, wait: 'Waterfall', settle: 3000, name: 'trace-cache-miss' },
    { path: '/service-map?range=15m', wait: svc, settle: 5000, name: 'service-map' },
    { path: `/services/${encodeURIComponent(svc)}?range=15m`, wait: svc, settle: 4000, name: 'service' },
  ]);
});
