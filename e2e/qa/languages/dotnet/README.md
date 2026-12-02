# C# (.NET): instrumentation sending to nochaos (desk test)

**Goal:** prove that a real HTTP app in C# (.NET) reaches nochaos with traces, metrics and logs, that the platform numbers match exactly what was sent, and record whether the logs carry `trace_id`/`span_id` (the basis for the future logs↔traces correlation).

**Preconditions:** Docker; account `boutique-k8s` (Business plan) with the `qa-langs` environment and a key created by the campaign (`../lib/key.mjs up`, revoked at the end of `../run-all.sh`); credentials read at run time from `results/preprod/accounts.json` (no secret in this folder). OTLP/HTTP endpoint from `/api/me` (`https://ingest.nochaos.io`), variables identical to the Get started ones (HTTP tab).

**App contract** (port 8080, Docker network `qa-langs-net`):

| Endpoint | Does | Log |
| --- | --- | --- |
| `GET /work?i=N` | calls the HTTP downstream `qa-langs-downstream` (nginx without instrumentation) and, when the language has a ready-made Redis instrumentation, `INCR` on `qa-langs-redis`; 200 | INFO `qa-work ok i=N` |
| `GET /error?i=N` | throws an exception `qa boom ... i=N`; 500 | ERROR `qa-work failed i=N` |

**Steps:** `./run.sh` (or `../run-all.sh dotnet`): builds the image, starts the app, waits for the port (TCP only, without creating a span), sends the requests from inside the network with `curl`, waits for the flush, stops the container with SIGTERM (final flush) and runs `../lib/verify.mjs`, which queries the platform API and takes the cropped screenshots.

## auto: .NET Automatic Instrumentation (zero-code)

**Instrumentation method:** ASP.NET Core 9 minimal API + HttpClient + StackExchange.Redis + ILogger, with no OpenTelemetry package. The image installs `otel-dotnet-auto-install.sh` v1.19.0 and the process starts with `instrument.sh` (CLR profiler + startup hook). The installer now requires the GitHub CLI to verify the release, or `SKIP_RELEASE_VERIFICATION=true`.

**Files:** [`auto/Program.cs`](auto/Program.cs), [`auto/qa.csproj`](auto/qa.csproj), [`auto/Dockerfile`](auto/Dockerfile)

**Input:** 20 `GET /work` + 5 `GET /error` = 25 requests, 25 log lines with the `qa-work` marker. Service `ql-dotnet-auto-f4`, environment `qa-langs`, run at 2026-11-05 23:11:42 UTC.

**Expected:** in APM 25 requests (SERVER spans) with 5 errors; 25 traces in search, 5 with an error; the `/work` trace with the downstream CLIENT span; one error group with 5 occurrences; metric series with `service_name`; 25 log lines, all with `trace_id` and `span_id` that open the trace.

**Actual** (platform API):

| Check | Result | Detail |
| --- | --- | --- |
| APM: requests (SERVER spans) = sent | ok | 25 of 25 |
| APM: errors = sent | ok | 5 of 5 |
| Traces: search finds all | ok | 25 of 25 (GET /work\|/error) |
| Traces: error filter | ok | 5 of 5 (GET /error) |
| Trace /work: SERVER span + downstream call (CLIENT) | ok | client:INCR, server:GET /work, client:GET |
| Errors: exception group with the occurrences | **failed** | Error "GET /error" x5 |
| Errors: a single group per failure (no duplicate) | ok | 1 group(s) for GET /error |
| Metrics: series with the service's service_name | ok | aspnetcore_routing_match_attempts_total, dns_lookup_duration_seconds_bucket, dns_lookup_duration_seconds_count, dns_lookup_duration_seconds_sum, dotnet_assembly_count, dotnet_exceptions_total, dotnet_gc_collections_total, dotnet_gc_heap_allocated_bytes_total |
| Logs: "qa-work" lines = requests | ok | 25 of 25 |
| Logs: trace_id/span_id on every line | ok | 25/25 with trace_id, 25 with span_id |
| Logs→Trace: the log trace_id opens the trace | ok | 9ccfd0b726fa3cac34bec07dd3514d5d HTTP 200 |

- RED: 25 req, 5 errors, rate 20%, p50 0.44 ms, p95 17.09 ms
- spans of trace `9ccfd0b726fa3cac34bec07dd3514d5d`: client `INCR`, server `GET /work`, client `GET`
- metrics: `aspnetcore_routing_match_attempts_total`, `dns_lookup_duration_seconds_bucket`, `dns_lookup_duration_seconds_count`, `dns_lookup_duration_seconds_sum`, `dotnet_assembly_count`, `dotnet_exceptions_total`, `dotnet_gc_collections_total`, `dotnet_gc_heap_allocated_bytes_total`, `dotnet_gc_last_collection_heap_fragmentation_size_bytes`, `dotnet_gc_last_collection_heap_size_bytes`, `dotnet_gc_last_collection_memory_committed_size_bytes`, `dotnet_gc_pause_time_seconds_total`, `dotnet_jit_compilation_time_seconds_total`, `dotnet_jit_compiled_il_size_bytes_total`, `dotnet_jit_compiled_methods_total`, `dotnet_monitor_lock_contentions_total`, `dotnet_process_cpu_count`, `dotnet_process_cpu_time_seconds_total`, `dotnet_process_memory_working_set_bytes`, `dotnet_thread_pool_queue_length_total`, `dotnet_thread_pool_thread_count_total`, `dotnet_thread_pool_work_item_count_total`, `dotnet_timer_count`, `http_client_active_requests`, `http_client_open_connections`, `http_client_request_duration_seconds_bucket`, `http_client_request_duration_seconds_count`, `http_client_request_duration_seconds_sum`, `http_client_request_time_in_queue_seconds_bucket`, `http_client_request_time_in_queue_seconds_count`, `http_client_request_time_in_queue_seconds_sum`, `http_server_active_requests`, `http_server_request_duration_seconds_bucket`, `http_server_request_duration_seconds_count`, `http_server_request_duration_seconds_sum`, `kestrel_active_connections`, `kestrel_connection_duration_seconds_bucket`, `kestrel_connection_duration_seconds_count`, `kestrel_connection_duration_seconds_sum`, `kestrel_queued_connections`, `oop_red_calls_total`, `oop_red_duration_milliseconds_bucket`, `oop_red_duration_milliseconds_count`, `oop_red_duration_milliseconds_sum`, `process_cpu_time_seconds_total`, `process_memory_usage_bytes`, `process_memory_virtual_bytes`, `process_thread_count`, `process_unix_file_descriptor_count`, `process_uptime_seconds`
- logs: 25 lines, 25 with trace_id, 25 with span_id, severities Error/Information
- error groups: Error "GET /error" (GET /error) x5

**Verdict: PASSED WITH NOTES** (traces PASS, metrics PASS, logs PASS, log↔trace PASS, error group FAIL)

**Evidence:**

Service row in APM > Services (environment qa-langs, 15 min):

![01-service-apm.png](results/auto/01-service-apm.png)

Waterfall of a `GET /work` trace (SERVER + downstream CLIENT + Redis when present):

![02-trace-work.png](results/auto/02-trace-work.png)

Error group of the exception thrown in `/error`:

![03-error-group.png](results/auto/03-error-group.png)

Logs > "Logs for this trace" (`trace_id:=` query opened from the trace):

![04-trace-logs.png](results/auto/04-trace-logs.png)

Outputs: [result.json](results/auto/result.json), [verify.log](results/auto/verify.log), [traffic.txt](results/auto/traffic.txt), [app.log](results/auto/app.log)

## Notes

- ILogger exported by the auto-instrumentation with `trace_id`/`span_id` on 100% of the lines; `OTEL_DOTNET_AUTO_LOGS_INCLUDE_FORMATTED_MESSAGE=true` so the body comes formatted.
- The v1.19 installer fails without the GitHub CLI: `SKIP_RELEASE_VERIFICATION=true` (FINDINGS, gap 4).
- **Error group without the exception type** (FINDINGS D6): the ASP.NET Core auto-instrumentation does not record an `exception` event (not even with `OTEL_DOTNET_AUTO_TRACES_ASPNETCORE_RECORD_EXCEPTION=true`, runs f3 and f4: [verify-f3-without-record-exception.log](results/verify-f3-without-record-exception.log)); it sets `error.type=System.InvalidOperationException` on the SERVER span, which the platform ignores: the group becomes `Error "GET /error"` x5, with no type, message or stack. The count (5) is right; that is why the group verdict is a content failure, not a count failure.
