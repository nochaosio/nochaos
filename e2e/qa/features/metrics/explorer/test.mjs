// Metrics > Metrics explorer: OTLP -> VictoriaMetrics (Prometheus names) and the embedded Grafana.
import { CFG, ingest, otlpMetrics, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const p = CFG.runId; const svc = `qa-met-${p}`;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const n = (x) => `qa_${p}_${x}`;
const SPEC = {
  title: 'Metrics > Metrics explorer',
  objetivo: 'Verify that OTLP gauge, cumulative counter, up-down counter and histogram arrive with the expected Prometheus names (unit suffixes and _total), resource labels, exact rate and quantile, and that the embedded explorer queries the metric.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send 7 points (every 30 s, from 4 min to 1 min ago) of each metric', 'Query with PromQL (Grafana proxy) last value, rate, histogram and quantile', 'Query the series API and the name autocomplete', 'Open `/metrics` (embedded explorer) and crop the iframe'],
  entrada: `- Resource: \`service.name=qa-met-<RUN>\`, \`cloud.region=sa-east-1\`
- \`qa.<RUN>.queue.depth\` gauge \`{item}\`: 10..16, attribute \`queue=emails\`
- \`qa.<RUN>.requests\` cumulative sum \`{request}\`: 0, 300, ..., 1800 (10/s)
- \`qa.<RUN>.connections\` up-down counter: 42
- \`qa.<RUN>.payload.size\` gauge \`By\`: 2048
- \`qa.<RUN>.request.duration\` histogram \`s\`: 100 samples, bounds [0.1, 0.5, 1], buckets [50, 40, 10, 0], sum 10`,
  esperado: ['`qa_<RUN>_queue_depth` = 16 with labels `queue`, `cloud_region`', '`qa_<RUN>_requests_total` = 1800 and rate 10/s (± 0.5)', '`qa_<RUN>_connections` = 42 (no _total)', '`qa_<RUN>_payload_size_bytes` = 2048', 'histogram `_seconds_count` 100, `_sum` 10, cumulative buckets 50/90/100/100, p50 = 0.1', 'series and autocomplete include the metrics', 'embedded explorer loads'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const times = [240000, 210000, 180000, 150000, 120000, 90000, 60000];
  const metrics = [
    { name: `qa.${p}.queue.depth`, unit: '{item}', type: 'gauge', points: times.map((agoMs, i) => ({ agoMs, value: 10 + i, attrs: { queue: 'emails' } })) },
    { name: `qa.${p}.requests`, unit: '{request}', type: 'sum', points: times.map((agoMs, i) => ({ agoMs, value: i * 300, attrs: { route: '/api/orders' } })) },
    { name: `qa.${p}.connections`, unit: '{connection}', type: 'sum', monotonic: false, points: times.map((agoMs) => ({ agoMs, value: 42 })) },
    { name: `qa.${p}.payload.size`, unit: 'By', type: 'gauge', points: times.map((agoMs) => ({ agoMs, value: 2048 })) },
    { name: `qa.${p}.request.duration`, unit: 's', type: 'histogram', points: [
      { agoMs: 120000, count: 50, sum: 5, bounds: [0.1, 0.5, 1], buckets: [25, 20, 5, 0] },
      { agoMs: 60000, count: 100, sum: 10, bounds: [0.1, 0.5, 1], buckets: [50, 40, 10, 0] }] },
  ];
  const r = await ingest(c, key, 'metrics', otlpMetrics({ 'service.name': svc, 'cloud.region': 'sa-east-1' }, metrics));
  f.check('metrics accepted (HTTP 200)', r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 100)}`);
  const one = (q, want, eps = 1e-6) => until(async () => { const res = await c.promql(q); const v = Number(res[0]?.value?.[1]); return { done: res.length > 0 && near(v, want, eps), v, res }; }, { timeout: 150000 });
  let x = await one(`last_over_time(${n('queue_depth')}{service_name="${svc}"}[5m])`, 16);
  f.check('gauge: last value 16 (unit {item} dropped from the name)', near(x.v, 16), x.v);
  f.check('resource and point labels', x.res?.[0]?.metric?.queue === 'emails' && x.res?.[0]?.metric?.cloud_region === 'sa-east-1', JSON.stringify(x.res?.[0]?.metric || {}).slice(0, 200));
  x = await one(`max(${n('requests_total')}{service_name="${svc}"})`, 1800);
  f.check('counter: _total suffix and value 1800', near(x.v, 1800), x.v);
  x = await one(`sum(rate(${n('requests_total')}{service_name="${svc}"}[3m] offset 1m))`, 10, 0.5);
  f.check('counter: rate 10/s', near(x.v, 10, 0.5), x.v);
  x = await one(`max(last_over_time(${n('connections')}{service_name="${svc}"}[5m]))`, 42);
  f.check('up-down counter: 42 without _total', near(x.v, 42), x.v);
  x = await one(`max(last_over_time(${n('payload_size_bytes')}{service_name="${svc}"}[5m]))`, 2048);
  f.check('unit By becomes _bytes', near(x.v, 2048), x.v);
  x = await one(`max(last_over_time(${n('request_duration_seconds_count')}{service_name="${svc}"}[5m]))`, 100);
  f.check('histogram: _seconds_count 100', near(x.v, 100), x.v);
  x = await one(`max(last_over_time(${n('request_duration_seconds_sum')}{service_name="${svc}"}[5m]))`, 10);
  f.check('histogram: _sum 10', near(x.v, 10), x.v);
  const b = Object.fromEntries((await c.promql(`max by (le) (last_over_time(${n('request_duration_seconds_bucket')}{service_name="${svc}"}[5m]))`)).map((y) => [y.metric.le, Number(y.value[1])]));
  f.check('histogram: cumulative buckets', b['0.1'] === 50 && b['0.5'] === 90 && b['1'] === 100 && b['+Inf'] === 100, JSON.stringify(b));
  x = await one(`histogram_quantile(0.5, max by (le) (last_over_time(${n('request_duration_seconds_bucket')}{service_name="${svc}"}[5m])))`, 0.1, 0.001);
  f.check('histogram: p50 = 0.1 s', near(x.v, 0.1, 0.001), x.v);
  const series = await c.get(`/grafana/api/datasources/proxy/uid/metrics/api/v1/series?match[]=${encodeURIComponent(`{service_name="${svc}"}`)}`);
  f.check('series API lists the run series (>= 6)', (series.json?.data || []).length >= 6, `${series.json?.data?.length}`);
  const lbl = await c.get('/grafana/api/datasources/proxy/uid/metrics/api/v1/label/__name__/values');
  f.check('name autocomplete includes the metric', (lbl.json?.data || []).includes(n('queue_depth')), `${lbl.json?.data?.length} names`);
  await f.screen(`/metrics?range=15m`, { label: 'Metrics explorer', expect: [/Metrics explorer/i], frames: true,
    crops: [{ name: 'metrics-explorer', selector: '#main iframe', maxHeight: 700, caption: 'Embedded metrics explorer (Grafana/VictoriaMetrics)' }] });
});
