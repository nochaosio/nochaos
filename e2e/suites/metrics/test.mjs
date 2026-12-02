import { CFG, Suite, apiKey, ingest, otlpMetrics, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';
import { requests, sendRequests } from '../../lib/traffic.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

await new Suite('metrics').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const svc = `metrics-${CFG.runId}`;
  const p = CFG.runId; // metric names carry the run, so values are exact
  // Points every 30 s over 4 minutes, the last one 60 s old.
  const times = [240000, 210000, 180000, 150000, 120000, 90000, 60000];
  const cumulative = times.map((agoMs, i) => ({ agoMs, value: i * 300, attrs: { route: '/api/orders' } })); // +300 / 30 s = 10/s
  const metrics = [
    { name: `e2e.${p}.queue.depth`, unit: '{item}', type: 'gauge', points: times.map((agoMs, i) => ({ agoMs, value: 10 + i, attrs: { queue: 'emails' } })) },
    { name: `e2e.${p}.requests`, unit: '{request}', type: 'sum', points: cumulative },
    { name: `e2e.${p}.connections`, unit: '{connection}', type: 'sum', monotonic: false, points: times.map((agoMs) => ({ agoMs, value: 42 })) },
    { name: `e2e.${p}.payload.size`, unit: 'By', type: 'gauge', points: times.map((agoMs) => ({ agoMs, value: 2048 })) },
    { name: `e2e.${p}.request.duration`, unit: 's', type: 'histogram', points: [
      // 100 requests: 50 under 0.1 s, 40 under 0.5 s, 10 under 1 s (cumulative histogram, two points)
      { agoMs: 120000, count: 50, sum: 5, bounds: [0.1, 0.5, 1], buckets: [25, 20, 5, 0] },
      { agoMs: 60000, count: 100, sum: 10, bounds: [0.1, 0.5, 1], buckets: [50, 40, 10, 0] },
    ] },
  ];
  const r = await ingest(c, key, 'metrics', otlpMetrics({ 'service.name': svc, 'service.namespace': 'e2e', 'cloud.region': 'sa-east-1' }, metrics));
  s.check('metrics accepted', r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 120)}`);
  // Delta temporality (what .NET and some SDKs send): 5 per 30 s.
  const delta = JSON.parse(otlpMetrics({ 'service.name': svc }, [{ name: `e2e.${p}.jobs`, unit: '{job}', type: 'sum', points: times.map((agoMs) => ({ agoMs, value: 5 })) }]));
  const dm = delta.resourceMetrics[0].scopeMetrics[0].metrics[0];
  dm.sum.aggregationTemporality = 1;
  dm.sum.dataPoints.forEach((dp, i) => { dp.startTimeUnixNano = String(BigInt(dp.timeUnixNano) - 30000000000n); });
  const rd = await ingest(c, key, 'metrics', JSON.stringify(delta));
  s.check('delta counter accepted', rd.status === 200, `HTTP ${rd.status} ${rd.text.slice(0, 120)}`);

  const n = (x) => `e2e_${p}_${x}`;
  const one = async (q, want, eps = 1e-6) => {
    const last = await until(async () => {
      const res = await c.promql(q);
      const v = Number(res[0]?.value?.[1]);
      return { done: res.length > 0 && near(v, want, eps), v, res };
    }, { timeout: 120000 });
    return last;
  };
  let x = await one(`last_over_time(${n('queue_depth')}{service_name="${svc}"}[5m])`, 16);
  s.check('gauge: last value, unit in braces dropped from the name', near(x.v, 16), `${x.v} (${n('queue_depth')})`);
  s.check('labels: resource and point attributes', x.res?.[0]?.metric?.queue === 'emails' && x.res?.[0]?.metric?.cloud_region === 'sa-east-1' && x.res?.[0]?.metric?.service_namespace === 'e2e', JSON.stringify(x.res?.[0]?.metric));
  x = await one(`max(${n('requests_total')}{service_name="${svc}"})`, 1800);
  s.check('cumulative counter: _total suffix and last value', near(x.v, 1800), x.v);
  x = await one(`sum(rate(${n('requests_total')}{service_name="${svc}"}[3m] offset 1m))`, 10, 0.5);
  s.check('cumulative counter: rate 10/s', near(x.v, 10, 0.5), x.v);
  x = await one(`max(last_over_time(${n('connections')}{service_name="${svc}"}[5m]))`, 42);
  s.check('up-down counter: no _total suffix', near(x.v, 42), x.v);
  x = await one(`max(last_over_time(${n('payload_size_bytes')}{service_name="${svc}"}[5m]))`, 2048);
  s.check('unit By becomes _bytes', near(x.v, 2048), x.v);
  x = await one(`max(last_over_time(${n('request_duration_seconds_count')}{service_name="${svc}"}[5m]))`, 100);
  s.check('histogram: _count with unit s -> _seconds', near(x.v, 100), x.v);
  x = await one(`max(last_over_time(${n('request_duration_seconds_sum')}{service_name="${svc}"}[5m]))`, 10);
  s.check('histogram: _sum', near(x.v, 10), x.v);
  const b = await c.promql(`max by (le) (last_over_time(${n('request_duration_seconds_bucket')}{service_name="${svc}"}[5m]))`);
  const buckets = Object.fromEntries(b.map((y) => [y.metric.le, Number(y.value[1])]));
  s.check('histogram: cumulative buckets', buckets['0.1'] === 50 && buckets['0.5'] === 90 && buckets['1'] === 100 && buckets['+Inf'] === 100, JSON.stringify(buckets));
  x = await one(`histogram_quantile(0.5, max by (le) (last_over_time(${n('request_duration_seconds_bucket')}{service_name="${svc}"}[5m])))`, 0.1, 0.001);
  s.check('histogram: p50 = 0.1 s', near(x.v, 0.1, 0.001), x.v);
  const dj = await until(async () => {
    const res = await c.promql(`sum(sum_over_time(${n('jobs_total')}{service_name="${svc}"}[10m]))`);
    const res2 = await c.promql(`max(${n('jobs_total')}{service_name="${svc}"})`);
    return { done: res.length || res2.length, res, res2 };
  }, { timeout: 90000 });
  s.check('delta counter stored and queryable', !!dj.done, `sum_over_time ${dj.res?.[0]?.value?.[1]} · last ${dj.res2?.[0]?.value?.[1]}`);
  const series = await c.get(`/grafana/api/datasources/proxy/uid/metrics/api/v1/series?match[]=${encodeURIComponent(`{service_name="${svc}"}`)}`);
  s.check('series API lists the run\'s series', series.status === 200 && (series.json?.data || []).length >= 6, `${series.json?.data?.length} series`);
  const lbl = await c.get(`/grafana/api/datasources/proxy/uid/metrics/api/v1/label/__name__/values`);
  s.check('metric names autocomplete includes the run', (lbl.json?.data || []).includes(n('queue_depth')), `${lbl.json?.data?.length} names`);

  // --- dashboards --------------------------------------------------------------------------
  const t = await sendRequests(c, key, { caller: `${svc}-web`, callee: svc, requests: requests(30, { errors: 3 }) });
  s.check('RED traffic accepted', t.ok);
  const search = await c.get('/grafana/api/search?type=dash-db');
  const dashes = search.json || [];
  s.check('dashboards provisioned', search.status === 200 && dashes.length > 0, dashes.map((d) => d.uid).join(', '));
  const panelTitles = {};
  for (const d of dashes) {
    const dd = await c.get(`/grafana/api/dashboards/uid/${d.uid}`);
    const panels = (dd.json?.dashboard?.panels || []).length;
    panelTitles[d.uid] = (dd.json?.dashboard?.panels || []).map((x) => x.title).filter(Boolean);
    s.check(`dashboard ${d.uid} loads`, dd.status === 200 && panels > 0, `${panels} panels`);
  }
  // oop_red_calls_total holds the calls of each flush interval: summed over time, like the dashboard does.
  const redQ = await one(`sum(sum_over_time(oop_red_calls_total{service_name="${svc}",span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"}[15m]))`, 30, 0.01);
  s.check('RED dashboard metric has the calls', near(redQ.v, 30, 0.01), redQ.v);

  // --- UI ---------------------------------------------------------------------------------------
  const { visit } = await browser(s, c);
  await visit('/metrics', { settle: 6000 });
  // Grafana's own dashboard browser asks for teams, which a Viewer may not list (403): Grafana's, not the portal's.
  const teams = [/403 GET \/grafana\/api\/teams\/search/];
  // Grafana keeps the provisioned dashboards in the "nochaos" folder (what
  // the Grafana side of the Native / Grafana switch lists); the native list
  // (the default) shows each dashboard by title, not the folder.
  s.check('Grafana: provisioned dashboards are in the nochaos folder', dashes.length > 0 && dashes.every((d) => d.folderTitle === 'nochaos'), dashes.map((d) => `${d.uid}:${d.folderTitle}`).join(', '));
  await visit('/dashboards', { settle: 5000, expect: dashes.map((d) => d.title).filter(Boolean), allowFailed: teams, allowErrors: [/status of 403/] });
  await visit(`/dashboards?d=oop-red&service=${encodeURIComponent(svc)}&range=15m`, { settle: 8000, expect: (panelTitles['oop-red'] || []).slice(0, 2) });
});
