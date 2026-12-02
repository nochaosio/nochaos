---
title: Hosts and VMs
description: CPU, memory, load, disks and network of Linux servers and VMs through the Collector's hostmetrics receiver.
order: 5
---

Servers and virtual machines report through the OpenTelemetry Collector's
`hostmetrics` receiver and appear in
[Infrastructure › Hosts](/infrastructure/hosts-and-kubernetes/#hosts).

## Install the Collector

Install `otelcol-contrib` from the
[releases page](https://github.com/open-telemetry/opentelemetry-collector-releases/releases)
(`.deb` and `.rpm` packages set up a systemd service), then save this as
`/etc/otelcol-contrib/config.yaml`:

```yaml
receivers:
  hostmetrics:
    collection_interval: 60s   # metrics are kept at one point per minute
    # root_path: /hostfs   # when running in a container with the host / mounted at /hostfs
    scrapers:
      cpu: { metrics: { system.cpu.utilization: { enabled: true }, system.cpu.logical.count: { enabled: true } } }
      memory: { metrics: { system.memory.utilization: { enabled: true } } }
      filesystem: { metrics: { system.filesystem.utilization: { enabled: true } } }
      load: {}
      network: {}
      disk: {}

processors:
  resourcedetection: { detectors: [system], system: { hostname_sources: [os] } }
  batch: {}

exporters:
  otlphttp/nochaos:
    endpoint: https://ingest.nochaos.example.com
    headers: { Authorization: "Bearer ${env:NOCHAOS_TOKEN}" }

service:
  pipelines:
    metrics: { receivers: [hostmetrics], processors: [resourcedetection, batch], exporters: [otlphttp/nochaos] }
```

Put the key in the service's environment file,
`/etc/otelcol-contrib/otelcol-contrib.conf`:

```bash
NOCHAOS_TOKEN=<YOUR_API_KEY>
```

and restart:

```bash
sudo systemctl restart otelcol-contrib
```

## Why these settings

- `system.cpu.logical.count` is off by default in `hostmetrics`. Without it the
  host shows **0 CPUs**.
- The `*.utilization` metrics are off by default too; the Hosts screen uses
  them for the CPU, memory and disk gauges.
- `resourcedetection` with `hostname_sources: [os]` sets `host.name` to the
  machine's own hostname, which is how hosts are listed.

## In a container

Mount the host's root file system read-only and point the receiver at it:

```bash
docker run -d --name otelcol-host --restart unless-stopped \
  --pid host --network host \
  -v /:/hostfs:ro \
  -v "$PWD/config.yaml:/etc/otelcol-contrib/config.yaml:ro" \
  -e NOCHAOS_TOKEN=<YOUR_API_KEY> \
  otel/opentelemetry-collector-contrib:latest
```

and uncomment `root_path: /hostfs` in the configuration.

## The same Collector for applications

The host Collector can also receive OTLP from the applications on the machine:
add the `otlp` receiver and the trace and log pipelines from
[OpenTelemetry Collector](/send-data/collector/).
