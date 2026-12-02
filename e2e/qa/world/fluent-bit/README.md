# Fluent Bit: logs-only pipeline (tail + syslog) over OTLP

The most common "we only have logs" customer: Fluent Bit on a VM tailing an
application log and receiving syslog, shipping with its `opentelemetry`
output straight to nochaos. No collector, no SDK.

| Part | What it does |
| --- | --- |
| `gen.py` | writes **30 lines** to `/var/log/app/app.log` (`level=INFO` x20, `WARN` x7, `ERROR` x3, orders 0..29) and sends **10 RFC 5424 syslog messages** over UDP (host `billing-host`, app `billing`, pid 42) |
| `fluent-bit.yaml` | Fluent Bit 4.0.3: `tail` with a regex parser, `syslog` (udp 5140, `syslog-rfc5424`), each with `opentelemetry_envelope` + `content_modifier` setting `service.name` on the resource; output `opentelemetry` to `ingest:443/v1/logs`, `logs_body_key message`, `logs_severity_text_message_key level`, `logs_body_key_attributes true` |

## Expected (exact)

| Check | Expected |
| --- | --- |
| `tw-fb-<run>-file` lines | 30, orders 0..29 each once, body = parsed message |
| severity of the tail lines | INFO 20, WARN 7, ERROR 3 |
| `tw-fb-<run>-syslog` messages | 10, body = MSG part, `host`/`ident`/`pid` as attributes |
| log explorer stats by service | 2 services, 30 + 10 = 40 |

Note (not a platform defect): Fluent Bit does not translate the syslog PRI into
an OTLP severity, so syslog lines show as `Unspecified` unless a processor
sets it (the Vector scenario does).

Run: `qa/world/run.sh fluent-bit` (about 30 s).
