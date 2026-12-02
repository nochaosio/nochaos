import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, Suite, apiKey, signIn, until } from '../../../lib/oop.mjs';
import { run, snippet } from '../../../lib/onboard.mjs';

const APPS = join(dirname(fileURLToPath(import.meta.url)), 'apps');
const envOf = (code) => Object.fromEntries([...code.matchAll(/^export (\w+)="([^"]*)"/gm)].map((m) => [m[1], m[2]]));

await new Suite('onboarding/sdk').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const http = envOf(await snippet(s, c, 'sdk', key, { proto: 'http' }));
  const grpc = envOf(await snippet(s, c, 'sdk', key, { proto: 'grpc', screenshot: false }));
  s.check('HTTP tab: endpoint, protocol, auth header', http.OTEL_EXPORTER_OTLP_ENDPOINT === (CFG.containerIngest.replace(/\/$/, '') || c.shownIngest) && http.OTEL_EXPORTER_OTLP_PROTOCOL === 'http/protobuf' && http.OTEL_EXPORTER_OTLP_HEADERS === `Authorization=Bearer%20${key.plain}`, JSON.stringify({ ...http, OTEL_EXPORTER_OTLP_HEADERS: '…' }));
  s.check('gRPC tab: protocol grpc', grpc.OTEL_EXPORTER_OTLP_PROTOCOL === 'grpc');
  if (!http.OTEL_EXPORTER_OTLP_ENDPOINT) throw new Error('no snippet: cannot configure the apps');

  // The apps run the snippet as the portal shows it. When it names this
  // machine (a local install: localhost), the container shares the host's
  // network, or localhost would be the container itself and every export
  // would fail.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(http.OTEL_EXPORTER_OTLP_ENDPOINT || c.ingest).hostname);
  const docker = (label, image, env, cmd) => run(s, label, CFG.docker, ['run', '--rm', ...(local ? ['--network', 'host'] : []), '-v', `${APPS}:/app:ro`, '-w', '/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image, 'sh', '-c', cmd], { timeout: 600000 });
  // Tuning only (faster export in a short-lived app); exporters come from the snippet.
  const fast = { OTEL_METRIC_EXPORT_INTERVAL: '2000', OTEL_BSP_SCHEDULE_DELAY: '500', OTEL_BLRP_SCHEDULE_DELAY: '500' };

  const checkApp = async (label, svc, { logs = true, metric = true, calls = 20, errors = 0 } = {}) => {
    const red = await until(async () => {
      const r = await c.get('/api/red/services?range=15m');
      const row = (r.json?.services || []).find((x) => x.service === svc);
      return { done: row && Math.round(row.rps * 900) >= calls, row };
    });
    s.check(`${label}: ${calls} requests in APM`, red.row && Math.round(red.row.rps * 900) === calls, `${((red.row?.rps || 0) * 900).toFixed(1)} of ${calls}`);
    if (errors) s.check(`${label}: error rate`, red.row && Math.abs(red.row.error_rate - errors / calls) < 0.01, red.row?.error_rate);
    const tr = await c.get(`/api/traces/search?service=${svc}&range=15m&limit=50`);
    s.check(`${label}: traces searchable`, (tr.json || []).length === calls, `${tr.json?.length}`);
    if (metric) {
      const m = await until(async () => {
        const v = Number((await c.promql(`sum(max_over_time(e2e_sdk_orders_total{service_name="${svc}"}[10m]))`))[0]?.value?.[1] || 0);
        return { done: v >= 20, v };
      });
      s.check(`${label}: counter e2e.sdk.orders = 20`, m.v === 20, m.v);
    }
    if (logs) {
      const l = await until(async () => {
        const rows = await c.logsql(`_time:15m service.name:="${svc}" "processed"`);
        return { done: rows.length >= 20, n: rows.length, row: rows[0] };
      });
      s.check(`${label}: 20 log lines`, l.n === 20, l.n);
      s.check(`${label}: logs correlated with traces`, !!l.row?.trace_id, l.row?.trace_id);
    }
  };

  const py = `pip install -q --disable-pip-version-check --root-user-action=ignore opentelemetry-distro opentelemetry-exporter-otlp >/dev/null && opentelemetry-instrument python app.py`;
  const pyEnv = { OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED: 'true', OTEL_LOGS_EXPORTER: 'otlp', ...fast };

  const svcH = `sdk-py-http-${CFG.runId}`;
  const r1 = await docker('python-http', 'python:3.15-slim', { ...http, ...pyEnv, OTEL_SERVICE_NAME: svcH }, py);
  s.check('Python app (HTTP) runs', r1.code === 0 && r1.text.includes('done'), r1.text.slice(-300));
  s.check('Python app (HTTP): no export errors', !/Failed to export|StatusCode\.|403|401|Exception while exporting|Connection refused|ECONNREFUSED|Max retries exceeded/i.test(r1.text), (r1.text.match(/.*(Failed|Error).*/) || [''])[0].slice(0, 200));
  await checkApp('Python HTTP', svcH);

  // Python's gRPC exporter fails silently: ask telemetrygen first, it prints the status.
  const host = new URL(grpc.OTEL_EXPORTER_OTLP_ENDPOINT || c.ingest).host;
  const probe = CFG.get('SDK_GRPC', '1') === '1' ? await run(s, 'grpc-probe', CFG.docker, ['run', '--rm', CFG.telemetrygenImage, 'traces', '--otlp-endpoint', `${host}:443`,
    '--otlp-header', `Authorization="Bearer ${key.plain}"`, '--service', `grpc-probe-${CFG.runId}`, '--traces', '1'], { timeout: 120000 }) : null;
  // grpc-go logs "code = Canceled ... the client connection is closing" on every clean shutdown.
  const probeErrors = probe?.text.split('\n').filter((l) => !/code = Canceled desc = grpc: the client connection is closing/.test(l)).join('\n') || '';
  const grpcOk = probe && !/rpc error|PermissionDenied|Unavailable|Unauthenticated/i.test(probeErrors);
  if (probe) s.check('gRPC reaches the ingestion (OTLP/gRPC on :443)', grpcOk, grpcOk ? '' : (probeErrors.match(/rpc error:.*/) || [''])[0].slice(0, 220));
  if (probe && !grpcOk) s.skip('Python app over gRPC', 'the endpoint refuses gRPC (see the check above): behind Cloudflare, enable Network > gRPC on the zone');
  else if (CFG.get('SDK_GRPC', '1') === '1') {
    const svcG = `sdk-py-grpc-${CFG.runId}`;
    const r2 = await docker('python-grpc', 'python:3.15-slim', { ...grpc, ...pyEnv, OTEL_SERVICE_NAME: svcG }, py);
    s.check('Python app (gRPC) runs', r2.code === 0 && r2.text.includes('done'), r2.text.slice(-300));
    s.check('Python app (gRPC): no export errors', !/Failed to export|StatusCode\.|Exception while exporting/i.test(r2.text), (r2.text.match(/.*(Failed|StatusCode|Error).*/) || [''])[0].slice(0, 200));
    await checkApp('Python gRPC', svcG);
  } else s.skip('Python app over gRPC', 'SDK_GRPC=0');

  const svcN = `sdk-node-${CFG.runId}`;
  const node = 'cd /tmp && npm init -y >/dev/null && npm install --silent --no-audit --no-fund @opentelemetry/api @opentelemetry/auto-instrumentations-node >/dev/null && NODE_PATH=/tmp/node_modules node --require @opentelemetry/auto-instrumentations-node/register /app/app.js';
  const r3 = await docker('node-http', 'node:26-slim', { ...http, ...fast, OTEL_SERVICE_NAME: svcN }, node);
  s.check('Node app (HTTP) runs', r3.code === 0 && r3.text.includes('done'), r3.text.slice(-300));
  await checkApp('Node HTTP', svcN, { logs: false, metric: false, calls: 20, errors: 2 });
  const hm = await until(async () => ({ done: (await c.promql(`sum(count_over_time({__name__=~"http_server_(request_)?duration.*_count",service_name="${svcN}"}[10m]))`)).length > 0 }), { timeout: 90000 });
  s.check('Node HTTP: http server duration metric from the instrumentation', hm.done);
});
