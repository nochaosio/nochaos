# qa/languages: the 10 languages sending to nochaos

Each folder has a real HTTP app in Docker (HTTP downstream, Redis when the language has a ready-made instrumentation, error endpoint, logs), instrumented the way a customer would do it, and a desk test (`README.md`) with input, expected, actual, verdict and cropped screenshots. The numbers come from the platform API (`lib/verify.mjs`), not from the UI.

```sh
./run-all.sh                 # all cases; creates and revokes the qa-langs environment key
./run-all.sh python java     # only some folders
KEEP_KEY=1 ./run-all.sh      # keeps the key to rerun
node lib/readme.mjs && node lib/index.mjs   # regenerates the READMEs from the result.json files
```

Account `boutique-k8s` (Business), environment `qa-langs`, credentials read at run time from `results/preprod/accounts.json` (no secret here). Each case sends **20 `GET /work` + 5 `GET /error`** and writes **25 log lines** with the `qa-work` marker; the service name carries the `RUN_ID` so the count is exact.

## Matrix

| Language | Method | Traces (25 req, 5 errors) | Metrics | Logs (25) | Log↔trace (`trace_id` in logs) | Error group | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Python](python/) | auto: Auto-instrumentation (zero-code) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [Python](python/) | manual: Manual SDK | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [Python](python/) | collector-gateway: App → OpenTelemetry Collector (gateway) → nochaos | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [JavaScript (Node.js)](nodejs/) | auto: Auto-instrumentation (zero-code) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | CAVEAT | **PASSED WITH NOTES** |
| [TypeScript](typescript/) | manual: SDK configured in code (NodeSDK) + manual spans | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | CAVEAT | **PASSED WITH NOTES** |
| [Java](java/) | auto: Java agent (zero-code) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [Java](java/) | manual: Manual SDK | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [C# (.NET)](dotnet/) | auto: .NET Automatic Instrumentation (zero-code) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | **FAIL** | **PASSED WITH NOTES** |
| [Go](go/) | manual: Manual SDK | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [Go](go/) | ebpf-beyla: eBPF zero-code (Beyla 3.40) | PASS (25/25, 5/5) | PASS | N/A | N/A | PASS | **PASS** |
| [PHP](php/) | auto: opentelemetry extension + auto-* packages (zero-code) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | CAVEAT | **PASSED WITH NOTES** |
| [Ruby](ruby/) | auto: instrumentation-all (`use_all`) | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [Rust](rust/) | manual: Manual SDK | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |
| [C++](cpp/) | manual: Manual SDK | PASS (25/25, 5/5) | PASS | PASS (25/25) | PASS (25/25) | PASS | **PASS** |

CAVEAT = it worked, but with defect D2 from [FINDINGS.md](FINDINGS.md) (one failure becomes two error groups). The .NET FAIL is about content, not count: the group has the 5 occurrences, but without the exception type (D6). Language outside the main list: none (all 10 ran; Kotlin was not needed).

## Which SDKs put `trace_id`/`span_id` in the logs

Basis for the future logs↔traces correlation. "Yes" = 100% of the 25 lines with both fields, and the `trace_id` opens the trace in the API.

| Language / method | Log library | trace_id + span_id |
| --- | --- | --- |
| Python auto | logging + logging instrumentation | yes (25/25) |
| Python manual | logging + `LoggingHandler` | yes (25/25) |
| Python collector-gateway | logging (via gateway) | yes (25/25) |
| JavaScript (Node.js) auto | pino (pino instrumentation) | yes (25/25) |
| TypeScript manual | winston (instrumentation-winston) | yes (25/25) |
| Java auto | Logback (agent) | yes (25/25) |
| Java manual | Logback `OpenTelemetryAppender` | yes (25/25) |
| C# (.NET) auto | ILogger (auto-instrumentation) | yes (25/25) |
| Go manual | slog + `otelslog` (`*Context`) | yes (25/25) |
| Go ebpf-beyla | does not export logs | N/A (no logs) |
| PHP auto | Monolog + OTel handler | yes (25/25) |
| Ruby auto | Logger + `instrumentation-logger` | yes (25/25) |
| Rust manual | `tracing` + `appender-tracing` | yes (25/25) |
| C++ manual | Logs API (`logger->Info`) | yes (25/25) |

## Structure

```
lib/common.sh     network, downstream (nginx), Redis, curl client, run_case (app -> traffic -> flush -> verify)
lib/verify.mjs    checks through the API + cropped screenshots (qa/lib/shot.mjs) -> results/<method>/result.json
lib/key.mjs       creates/revokes the environment key (ledger with ids only, outside the repo)
lib/session.mjs   login reusing the session (the portal blocks the IP after failures, see FINDINGS D4)
lib/cases.mjs     what each case does (README text)
<language>/       app(s), Dockerfile(s), run.sh, README.md (desk test), results/
```

Defects, documentation gaps and improvements: [FINDINGS.md](FINDINGS.md). Cross-cutting evidence: [evidence-error-groups-timeline.txt](evidence-error-groups-timeline.txt), [evidence-f1-lost-error-groups.txt](evidence-f1-lost-error-groups.txt).
