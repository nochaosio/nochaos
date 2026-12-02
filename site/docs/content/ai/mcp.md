---
title: AI clients (MCP)
description: Ask about your telemetry from Claude, Cursor or any client that speaks the Model Context Protocol, with a read-only key.
order: 17
---

The MCP server lets any AI client that speaks the
[Model Context Protocol](https://modelcontextprotocol.io) (Claude Code, Claude
Desktop, Cursor, VS Code, ChatGPT connectors, your own agents) answer questions
with your account's data: "which service has the highest error rate in the
last hour?", "show me the slowest checkout traces", "what changed in the last
deployment?". The model picks the tools; the platform answers from your own
storage.

> [!NOTE]
> The MCP server is **off by default** for every account. To use it, ask us to
> turn it on for your account. Until then **Settings › AI / MCP** is hidden
> and MCP keys are refused.

## Endpoint and keys

| | |
|---|---|
| Endpoint | `https://nochaos.example.com/mcp` (Streamable HTTP, JSON answers) |
| Auth header | `Authorization: Bearer mcp_...` |
| Keys | Created by admins on **Settings › AI / MCP**, shown once. Up to 10 active keys per account. |
| Rate | 240 calls per minute per key |

An MCP key is **read-only**. It acts as the member who created it, always with
the viewer role, so it sees what a viewer sees and can change nothing. It
never reaches members, API keys, MCP keys, billing, privacy settings, session
replay recordings and share links, heartbeat ping tokens, or the embedded
Grafana and Jaeger.

A key stops working when it is revoked, when the member who created it leaves
the account, or when the account is suspended or deleted. Ingestion keys
(`oop_`) are not accepted by the MCP server, and MCP keys are not accepted for
ingestion.

## Connect a client

**Settings › AI / MCP** shows these snippets with your key filled in.

Claude Code:

```bash
claude mcp add --transport http nochaos https://nochaos.example.com/mcp \
  --header "Authorization: Bearer mcp_..."
```

Cursor, Claude Desktop, VS Code and other clients (`mcp.json`):

```json
{"mcpServers": {"nochaos": {"type": "http", "url": "https://nochaos.example.com/mcp",
  "headers": {"Authorization": "Bearer mcp_..."}}}}
```

Any HTTP client:

```bash
curl -s https://nochaos.example.com/mcp -H "Authorization: Bearer mcp_..." \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_services","arguments":{"range":"1h"}}}'
```

## Tools

The client only sees the tools of the modules that are on for your account.
Every tool is read-only.

| Area | Tools |
|---|---|
| Account | `whoami`, `list_environments`, `get_usage`, `get_insights` |
| APM | `get_overview`, `list_services`, `get_service`, `list_operations`, `search_traces`, `get_trace`, `get_service_map`, `get_dependencies`, `list_errors`, `get_error`, `list_deployments`, `get_deployment`, `list_failure_patterns`, `get_failure_pattern` |
| Logs | `list_log_patterns`, `get_log_pattern`, `query_logs` (LogsQL), `list_log_fields` |
| Metrics | `query_metrics` (MetricsQL), `list_metric_labels` |
| SLOs | `list_slos`, `get_slo` |
| Alerts | `list_alerts`, `get_alert_summary`, `get_alert_history` |
| Events | `search_events`, `query_events_sql` (read-only SQL) |
| Infrastructure | `list_hosts`, `get_host`, `get_kubernetes` |
| Frontend | `get_frontend_overview`, `search_sessions` |
| Schema changes | `list_schema_changes` |

Most tools take `env` (one of your environments; omit it for all) and `range`
(`15m`, `1h`, `6h`, `24h`, `3d`, `7d`, `15d` or `30d`; default `1h`, capped by
your account's retention).

Metric queries return at most 100 series of 300 points, log queries at most
500 lines, and queries time out after 10 seconds. Answers longer than 60,000
characters are cut, with a hint to narrow the call.

## Errors

- A bad argument, a bad query or a backend timeout comes back to the model as
  a tool error, so it can correct the call and try again.
- A missing, malformed or revoked key gets HTTP `401`.
- An account where the MCP server is not turned on gets HTTP `403`.
