import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { container, dockerLogs, isLocal, run, sh, snippet, trySh } from '../../../lib/onboard.mjs';

await new Suite('onboarding/collector').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const config = await snippet(s, c, 'collector', key);
  const file = join(s.dir, 'config.yaml');
  writeFileSync(file, config);
  // The config must start on an older and on the current otelcol-contrib.
  for (const image of [...new Set([CFG.collectorImage, CFG.get('COLLECTOR_IMAGE_LATEST', 'otel/opentelemetry-collector-contrib:0.164.0')])]) {
    const v = trySh(CFG.docker, ['run', '--rm', '-v', `${file}:/c.yaml:ro`, image, 'validate', '--config', '/c.yaml']);
    s.check(`config valid on ${image.split(':').pop()}`, v.ok, v.out.slice(0, 220));
  }
  // A local install: collector and telemetrygen on the host's network (the
  // collector's exporter reaches localhost); else a network of their own.
  const local = isLocal(c.ingest);
  const net = `nochaos-e2e-${CFG.runId}`;
  if (!local) {
    trySh(CFG.docker, ['network', 'create', net]);
    s.onCleanup(() => trySh(CFG.docker, ['network', 'rm', net]));
  }
  const at = local ? 'localhost' : 'otelcol';
  const col = container(s, 'otelcol', [...(local ? ['--network', 'host'] : ['--network', net, '--network-alias', 'otelcol']), '-v', `${file}:/etc/otelcol-contrib/config.yaml:ro`, CFG.collectorImage]);
  const boot = (await until(async () => { const l = dockerLogs(col); return { done: /Everything is ready|Error: /.test(l), l }; }, { timeout: 60000, every: 2000 })).l || '';
  s.check('collector starts with the shown config', /Everything is ready|Starting otelcol/i.test(boot) && !/Error: |failed to get config|cannot unmarshal/i.test(boot), boot.split('\n').filter((l) => /error|ready/i.test(l)).slice(0, 2).join(' | ').slice(0, 300));

  const svc = `collector-${CFG.runId}`;
  const tg = (label, args) => run(s, label, CFG.docker, ['run', '--rm', '--network', local ? 'host' : net, CFG.telemetrygenImage, ...args], { timeout: 180000 });
  const t1 = await tg('tg-traces-grpc', ['traces', '--otlp-endpoint', `${at}:4317`, '--otlp-insecure', '--service', svc, '--traces', '30', '--child-spans', '1']);
  const t2 = await tg('tg-traces-http', ['traces', '--otlp-http', '--otlp-endpoint', `${at}:4318`, '--otlp-insecure', '--service', svc, '--traces', '20', '--child-spans', '1']);
  const t3 = await tg('tg-metrics', ['metrics', '--otlp-endpoint', `${at}:4317`, '--otlp-insecure', '--service', svc, '--metrics', '10', '--otlp-metric-name', `collector_e2e_${CFG.runId}`]);
  const t4 = await tg('tg-logs', ['logs', '--otlp-endpoint', `${at}:4317`, '--otlp-insecure', '--service', svc, '--logs', '15', '--body', `collector e2e ${CFG.runId}`]);
  s.check('telemetrygen sent traces (gRPC + HTTP), metrics, logs to the collector', [t1, t2, t3, t4].every((x) => x.code === 0), [t1, t2, t3, t4].map((x) => x.code).join(','));
  await sleep(3000);
  const logs = dockerLogs(col);
  s.check('collector exported without errors', !/Exporting failed|permanent error|x509|connection refused|status code:? 40[13]|\b40[13] (Forbidden|Unauthorized)/i.test(logs), (logs.match(/.*(Exporting failed|error).*/i) || [''])[0].slice(0, 300));

  const red = await until(async () => {
    const r = await c.get('/api/red/services?range=15m');
    const row = (r.json?.services || []).find((x) => x.service === svc);
    return { done: row && Math.round(row.rps * 900) >= 50, row };
  });
  s.check('traces: 50 root (SERVER) spans in APM', red.row && Math.round(red.row.rps * 900) === 50, `${((red.row?.rps || 0) * 900).toFixed(1)} of 50`);
  const tr = await c.get(`/api/traces/search?service=${svc}&range=15m&limit=100`);
  s.check('traces: 50 traces of 2 spans', (tr.json || []).length === 50 && tr.json.every((t) => t.spans === 2), `${tr.json?.length} traces`);
  const m = await until(async () => {
    const res = await c.promql(`count_over_time({__name__=~"collector_e2e_${CFG.runId}.*",service_name="${svc}"}[10m])`);
    return { done: res.length > 0 && Number(res[0].value[1]) >= 1, v: res[0]?.value?.[1], name: res[0]?.metric?.__name__ };
  });
  // The 10 points arrive within seconds; plans store metrics at 60 s resolution
  // (VictoriaMetrics dedup), so they collapse into one point per minute.
  s.check('metrics: the series is stored (one point per minute)', Number(m.v) >= 1 && Number(m.v) <= 2, `${m.v} point(s) in 10 min (${m.name})`);
  const l = await until(async () => {
    const rows = await c.logsql(`_time:15m service.name:="${svc}"`);
    return { done: rows.length >= 15, n: rows.length };
  });
  s.check('logs: 15 records', l.n === 15, l.n);
});
