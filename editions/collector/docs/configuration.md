# Configuration

All configuration lives in [deploy/config](../deploy/config). Docker Compose
mounts these files; Kubernetes turns them into ConfigMaps through
[deploy/config/kustomization.yaml](../deploy/config/kustomization.yaml). Change
a file once and both deployments follow.

| File | Configures |
|---|---|
| `collector/<profile>.yaml` | The collector pipeline of each profile |
| `apikeys/apikeys.yaml` | Accepted API keys (hashes only) |
| `grafana/provisioning/` | Grafana datasources and dashboard folders |
| `grafana/dashboards/*.json` | Dashboards |
| `vmalert/*.yaml` | Alerting and recording rules |
| `alertmanager/alertmanager.yaml` | Where alerts are sent |
| `victoriametrics/scrape.yaml` | What VictoriaMetrics scrapes besides OTLP |

After a change: `make up` on Docker Compose (services whose files changed may
need `docker compose restart <service>`), or `kubectl apply -k` on Kubernetes
(ConfigMap names carry a content hash, so pods roll automatically).

## API keys

Keys are checked by the [apikeyauth extension](../extension/apikeyauthextension).
The keys file holds only SHA-256 hashes.

1. Create a key:

   ```bash
   go run ./cmd/omactl apikey new --name checkout --attr environment=production
   ```

2. Paste the printed entry into
   [apikeys.yaml](../deploy/config/apikeys/apikeys.yaml) and remove the `demo`
   entry.
3. Docker Compose picks up the change within 30 seconds, without a restart.
   On Kubernetes, run `kubectl apply -k`: the Secret gets a new name and the
   collectors roll to it.
4. Give the key to the client. It is not stored anywhere.

Use one key per service or team and environment: you can revoke one without
touching the others, and the key name shows up in collector logs.

The `environment` attribute of a key becomes `deployment.environment.name` on
everything sent with it, replacing whatever the client set.

## Retention

| Signal | Docker Compose | Kubernetes |
|---|---|---|
| Metrics | `RETENTION_METRICS` in `.env` (default `30d`) | `-retentionPeriod` in `victoriametrics.yaml` |
| Logs | `RETENTION_LOGS` (default `15d`) | `-retentionPeriod` in `victorialogs.yaml` |
| Traces | `RETENTION_TRACES` (default `7d`) | `-retentionPeriod` in `victoriatraces.yaml` |

On Kubernetes, prefer a patch in your own overlay to editing the base:

```yaml
# my-overlay/kustomization.yaml
resources:
  - github.com/nochaosio/nochaos/editions/collector/deploy/kubernetes/overlays/intermediate?ref=v0.1.0
patches:
  - target: {kind: StatefulSet, name: victorialogs}
    patch: |
      - op: replace
        path: /spec/template/spec/containers/0/args/2
        value: -retentionPeriod=30d
```

## Privacy rules

The default rules mask bearer tokens and card numbers. To also protect
e-mails and Brazilian tax ids, and drop cookies, edit the `privacy` processor
in the collector configuration of your profile:

```yaml
processors:
  privacy:
    rules:
      - {name: bearer_token, detector: bearer_token, action: mask}
      - {name: credit_card, detector: credit_card, action: mask}
      - {name: email, detector: email, action: hash}
      - {name: cpf, detector: cpf, action: mask}
    drop_attributes: [http.request.header.cookie]
    hash_key: ${env:PRIVACY_HASH_KEY}
```

Hashing keeps values groupable (the same e-mail always gives the same hash),
which is useful to count affected users without storing who they are. Set
`PRIVACY_HASH_KEY` in the collector environment and keep it secret.

All options: [privacy processor](../processor/privacyprocessor/README.md).

## LLM prices

The [genaicost processor](../processor/genaicostprocessor/README.md) ships public
list prices. Add your own models or negotiated prices:

```yaml
processors:
  genaicost:
    prices:
      - {model: llama-3.3-70b, provider: self-hosted, input: 0.2, output: 0.2}
```

The AI cost dashboard shows how many calls had no price.

## HTTP checks

Add URLs to the `http_check` receiver in `intermediate.yaml` (and
`professional-consumer.yaml`):

```yaml
receivers:
  http_check:
    collection_interval: 30s
    targets:
      - endpoint: https://shop.example.com/health
        method: GET
      - endpoint: https://api.example.com/ready
        method: GET
```

`EndpointDown` fires when a URL stops answering 2xx for two minutes.

## Alerts

Rules live in [deploy/config/vmalert](../deploy/config/vmalert), one file per
area. They use MetricsQL, a superset of PromQL. Test a change before applying
it:

```bash
docker run --rm -v "$PWD/deploy/config/vmalert:/rules:ro" \
  victoriametrics/vmalert:v1.156.0 -rule='/rules/*.yaml' -dryRun
```

Alerts reach people through Alertmanager. Uncomment a receiver in
[alertmanager.yaml](../deploy/config/alertmanager/alertmanager.yaml) and point
the route at it. Keep webhook URLs and passwords out of the repository: mount
them as files and use `*_file` settings.

An AI budget alert, as an example:

```yaml
- alert: AICostHigh
  expr: sum(increase(gen_ai_client_cost_total[1d])) > 50
  labels:
    severity: warning
  annotations:
    summary: "LLM calls cost {{ $value | humanize }} USD in the last 24 hours"
```

## Grafana

- Password: `GRAFANA_ADMIN_PASSWORD` in `.env` (Compose) or
  `deploy/config/grafana/admin.env` (Kubernetes, not committed).
- Provisioned dashboards are read-only. Save a copy to change one, or edit the
  JSON in `deploy/config/grafana/dashboards` and send a pull request.
- Sign-in with your identity provider: set the `GF_AUTH_*` variables described
  in the Grafana documentation.
