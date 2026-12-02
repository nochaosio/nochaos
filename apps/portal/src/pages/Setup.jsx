import { Box, CircleCheck, Cloud, Code2, Globe, HardDrive, Server, Ship, Terminal, Zap } from '../components/icons.jsx';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, CodeBlock, PageHeader, Segmented } from '../components/ui.jsx';
import { useMe } from '../lib/context.jsx';
import { moduleOn } from '../lib/features.js';
import { setupOverrides } from '../lib/extensions.js';
import { usePoll } from '../lib/hooks.js';

const METHODS = [
  ['sdk', 'OpenTelemetry SDK', Code2],
  ['collector', 'OpenTelemetry Collector', Server],
  ['k8s', 'Kubernetes operator', Cloud],
  ['hosts', 'Linux hosts', HardDrive],
  ['kubernetes', 'Kubernetes cluster', Ship],
  ['test', 'Send test data', Terminal],
  ['events', 'Business events', Zap],
  ['browser', 'Browser (RUM)', Globe],
];

// Collector configs use the classic component names (otlphttp, hostmetrics,
// resourcedetection): otelcol-contrib accepts them in every release, while
// the snake_case names (otlp_http, host_metrics...) only exist since 0.14x
// and an older collector refuses to start with them.
function snippets({ endpoint, host, token, proto, appUrl }) {
  return {
    browser: [
      '<!-- Frontend > Web vitals and Sessions: one script tag, before your own scripts. -->',
      `<script src="${appUrl}/sdk/nochaos.js"></script>`,
      '<script>',
      '  Nochaos.init({',
      `    endpoint: '${endpoint}',`,
      `    apiKey: '${token}',          // write-only: safe in a page`,
      "    privacy: 'balanced',          // inputs masked in the browser; 'strict' masks all text",
      "    attributes: { release: '2026.10.3' },",
      '  });',
      '  // After login: Nochaos.init(...) returns a recorder; recorder.identify({ id, email })',
      '</script>',
    ].join('\n'),
    sdk: [
      '# Works with every OpenTelemetry SDK (Java, .NET, Node.js, Python, Go, Ruby, PHP).',
      '# The environment (dev, qa, production...) comes from the API key scope.',
      'export OTEL_SERVICE_NAME="checkout"',
      `export OTEL_EXPORTER_OTLP_ENDPOINT="${endpoint}"`,
      `export OTEL_EXPORTER_OTLP_PROTOCOL="${proto === 'grpc' ? 'grpc' : 'http/protobuf'}"`,
      `export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20${token}"`,
      '',
      '# Python behind uvicorn: install uvicorn[standard]. The pure-Python parser drops the',
      '#   trace context after an h2c upgrade (Java\'s HTTP client sends one), merging traces.',
      '# Node with ESM ("type": "module"): start with --import @opentelemetry/auto-instrumentations-node/register',
      '#   and load ioredis/pino with createRequire; Fastify 5 also needs @fastify/otel registered.',
    ].join('\n'),
    collector: [
      '# A complete otelcol-contrib config: your apps send OTLP to this collector (4317 gRPC, 4318 HTTP),',
      '# it batches, retries and forwards everything with the key. Keep your own receivers and add this exporter.',
      'receivers:',
      '  otlp:',
      '    protocols:',
      '      grpc: { endpoint: 0.0.0.0:4317 }',
      '      http: { endpoint: 0.0.0.0:4318 }',
      'processors:',
      '  batch: {}',
      'exporters:',
      '  otlphttp/nochaos:',
      `    endpoint: ${endpoint}`,
      '    headers:',
      `      Authorization: "Bearer ${token}"`,
      '',
      'service:',
      '  pipelines:',
      '    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }',
      '    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }',
      '    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/nochaos] }',
    ].join('\n'),
    k8s: [
      '# 1. Store the key',
      'kubectl create secret generic nochaos \\',
      `  --from-literal=OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20${token}"`,
      '',
      '# 2. Instrumentation resource for the OpenTelemetry Operator',
      'apiVersion: opentelemetry.io/v1alpha1',
      'kind: Instrumentation',
      'metadata: { name: nochaos }',
      'spec:',
      `  exporter: { endpoint: ${endpoint} }`,
      '  env:',
      '    - name: OTEL_EXPORTER_OTLP_HEADERS',
      '      valueFrom: { secretKeyRef: { name: nochaos, key: OTEL_EXPORTER_OTLP_HEADERS } }',
      '  propagators: [tracecontext, baggage]',
      '  sampler: { type: parentbased_always_on }   # every trace; the operator warns when it is left unset',
      '',
      '# 3. Annotate workloads, e.g. instrumentation.opentelemetry.io/inject-java: "nochaos"',
    ].join('\n'),
    events: [
      '# One JSON object per line (NDJSON); event_type becomes a column, the whole object is stored as JSON',
      "cat > events.ndjson <<'JSON'",
      '{"event_type":"checkout.completed","amount":129.9,"items":3}',
      '{"event_type":"user.registered","tier":"pro","country":"BR"}',
      'JSON',
      '',
      `curl ${endpoint}/v1/events \\`,
      `  -H "Authorization: Bearer ${token}" \\`,
      '  -H "Content-Type: application/x-ndjson" \\',
      '  --data-binary @events.ndjson',
    ].join('\n'),
    hosts: [
      '# Infrastructure > Hosts. Install otelcol-contrib (deb/rpm) and save as /etc/otelcol-contrib/config.yaml',
      '# with NOCHAOS_TOKEN in the service environment (e.g. /etc/otelcol-contrib/otelcol-contrib.conf).',
      'receivers:',
      '  hostmetrics:',
      // The edge may admit a set number of points per minute: a shorter
      // interval spends that allowance faster and is stored at one per minute anyway.
      '    collection_interval: 60s   # metrics are kept at one point per minute',
      '    # root_path: /hostfs   # when running in a container with the host / mounted at /hostfs',
      '    scrapers:',
      // logical.count is off by default in hostmetrics: without it the host shows 0 CPUs.
      '      cpu: { metrics: { system.cpu.utilization: { enabled: true }, system.cpu.logical.count: { enabled: true } } }',
      '      memory: { metrics: { system.memory.utilization: { enabled: true } } }',
      '      filesystem: { metrics: { system.filesystem.utilization: { enabled: true } } }',
      '      load: {}',
      '      network: {}',
      '      disk: {}',
      'processors:',
      '  resourcedetection: { detectors: [system], system: { hostname_sources: [os] } }',
      '  batch: {}',
      'exporters:',
      '  otlphttp/nochaos:',
      `    endpoint: ${endpoint}`,
      '    headers: { Authorization: "Bearer ${env:NOCHAOS_TOKEN}" }',
      'service:',
      '  pipelines:',
      '    metrics: { receivers: [hostmetrics], processors: [resourcedetection, batch], exporters: [otlphttp/nochaos] }',
      '',
      `# NOCHAOS_TOKEN=${token}`,
    ].join('\n'),
    kubernetes: [
      '# Infrastructure > Kubernetes, with the official chart:',
      '# helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts',
      `kubectl create secret generic nochaos --from-literal=token=${token}`,
      '',
      '# node.yaml: one agent per node (kubelet and host metrics)',
      '#   helm install nochaos-node open-telemetry/opentelemetry-collector -f node.yaml',
      'mode: daemonset',
      'image: { repository: otel/opentelemetry-collector-contrib }',
      '# every node, tainted pools included (a node without the agent shows no CPU or memory)',
      'tolerations: [{ operator: Exists }]',
      'presets:',
      '  kubeletMetrics: { enabled: true }',
      '  hostMetrics: { enabled: true }',
      'extraEnvs: [{ name: NOCHAOS_TOKEN, valueFrom: { secretKeyRef: { name: nochaos, key: token } } }]',
      'config:',
      '  receivers:',
      '    # kubelet serving certificates are often self-signed (no IP SAN): without this, nodes show no CPU or memory',
      '    kubeletstats: { insecure_skip_verify: true, collection_interval: 60s }',
      '    # metrics are kept at one point per minute: scraping faster only sends more points',
      '    hostmetrics: { collection_interval: 60s, scrapers: { load: {} } }   # load: so cluster.yaml (no host preset) still validates',
      '    k8s_cluster: { collection_interval: 60s }   # used by cluster.yaml',
      '  processors:',
      '    resource/cluster: { attributes: [{ key: k8s.cluster.name, value: my-cluster, action: upsert }] }',
      '  exporters:',
      '    otlphttp/nochaos:',
      `      endpoint: ${endpoint}`,
      '      headers: { Authorization: "Bearer ${env:NOCHAOS_TOKEN}" }',
      '  service:',
      '    pipelines:',
      '      metrics: { processors: [resource/cluster, batch], exporters: [otlphttp/nochaos] }',
      '',
      '# cluster.yaml: a single replica for cluster state (pods, deployments, nodes)',
      '#   helm install nochaos-cluster open-telemetry/opentelemetry-collector -f cluster.yaml',
      '#   same as node.yaml, with:',
      'mode: deployment',
      'replicaCount: 1',
      'presets:',
      '  clusterMetrics: { enabled: true }',
    ].join('\n'),
    test: [
      'docker run --rm --network host \\',
      '  ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:latest traces \\',
      // OTLP/HTTP, like every other snippet: gRPC needs end-to-end HTTP/2, which a
      // proxy in front of the ingestion (Cloudflare without its gRPC setting) refuses
      // with a 403 while telemetrygen still exits 0. A plaintext endpoint (make dev)
      // needs --otlp-insecure, or the TLS handshake fails the same silent way.
      '  --otlp-http \\',
      `  --otlp-endpoint ${/:\d+$/.test(host) ? host : `${host}:${endpoint.startsWith('http://') ? 80 : 443}`} \\`,
      ...(endpoint.startsWith('http://') ? ['  --otlp-insecure \\'] : []),
      `  --otlp-header 'Authorization="Bearer ${token}"' \\`,
      '  --service checkout --rate 20 --duration 2m --child-spans 2',
    ].join('\n'),
  };
}

export default function Setup() {
  const { me } = useMe();
  const location = useLocation();
  // An extension may narrow this page for some accounts (lib/extensions.js setup).
  const [ov] = useState(() => setupOverrides(me));
  const hidden = new Set(ov.hideMethods || []);
  const token = location.state?.token || ov.token || '<YOUR_API_KEY>';
  const [method, setMethod] = useState(new URLSearchParams(location.search).get('method') || 'sdk');
  // The method goes into the URL (?method=) so a reload or a shared link opens it.
  // history.replaceState keeps location.state, where the first API key travels.
  const chooseMethod = (id) => {
    setMethod(id);
    const u = new URL(window.location.href);
    u.searchParams.set('method', id);
    window.history.replaceState(window.history.state, '', u);
  };
  // HTTP first: it goes through any proxy; gRPC needs HTTP/2 end to end.
  const [proto, setProto] = useState('http');
  // Arrival is checked through APM (RED from spans); without it, Usage shows ingestion.
  const apm = moduleOn(me, 'apm');
  const { data: svc } = usePoll(() => (apm ? api.redServices('15m', '') : Promise.resolve(null)), 10000, [apm]);
  const receiving = (svc?.services || []).length > 0;
  const code = snippets({ endpoint: me.ingest_url, host: me.ingest_url.replace(/^https?:\/\//, ''), token, proto, appUrl: window.location.origin })[method];

  return (
    <Page crumbs={[['Settings'], ['Get started']]}>
      <PageHeader title="Get started" subtitle="Send traces, metrics and logs with OpenTelemetry. One endpoint and one API key for every signal." />
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <div className="span2 stack">
          <Card title="1. Choose how to send data" tight
            actions={method === 'sdk' && ov.grpc !== false && <Segmented value={proto} onChange={setProto} options={[['http', 'HTTP'], ['grpc', 'gRPC']]} />}>
            <div className="method-grid">
              {METHODS.filter(([id]) => !hidden.has(id)).map(([id, label, Icon]) => (
                <button key={id} type="button" className={`btn ${method === id ? 'primary' : ''}`} onClick={() => chooseMethod(id)} title={label}><Icon /><span className="ellipsis">{label}</span></button>
              ))}
            </div>
            <div className="card-body"><CodeBlock>{code}</CodeBlock></div>
          </Card>
          {apm && (
          <Card title="2. Verify data is arriving">
            <div className="row" style={{ gap: 12 }}>
              {receiving ? <CircleCheck size={20} color="var(--ok)" /> : <span className="spinner" />}
              <div className="grow">
                <b>{receiving ? `Receiving data from ${svc.services.length} service(s)` : 'Waiting for the first spans…'}</b>
                <div className="muted small">{receiving ? 'RED metrics are computed from server and consumer spans.' : 'This check refreshes every 10 seconds.'}</div>
              </div>
              {receiving && <Link className="btn primary" to="/services">Open services</Link>}
            </div>
          </Card>
          )}
        </div>
        <Card title="Your connection">
          <dl className="kv">
            <dt>Endpoint</dt><dd className="mono">{me.ingest_url}</dd>
            <dt>Protocols</dt><dd>{ov.protocols || 'OTLP gRPC and HTTP'}</dd>
            <dt>Paths</dt><dd className="mono small">/v1/traces, /v1/metrics<br />/v1/logs, /v1/events{ov.rum !== false && ', /v1/rum'}</dd>
            <dt>Auth header</dt><dd className="mono small">Authorization: Bearer …</dd>
            <dt>API key</dt><dd>{token === '<YOUR_API_KEY>' ? <Link to="/api-keys">Create or view keys</Link> : <span className="badge ok">shown in the snippet</span>}</dd>
          </dl>
          <div className="muted small" style={{ marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', gap: 8 }}>
            <Box size={14} style={{ flex: 'none', marginTop: 2 }} />
            <span>Keep span names low-cardinality (<code>GET /users/:id</code>, not <code>GET /users/123</code>): each distinct name becomes its own metric series.</span>
          </div>
        </Card>
      </div>
    </Page>
  );
}
