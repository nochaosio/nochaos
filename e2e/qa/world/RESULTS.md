# qa/world results: production, 2026-11-14

Account `tw-world` (Business, made with `admin create-account`, deleted after
the run), `https://nochaos.io`. Screenshots kept outside the repo.

| Scenario | Run | Checks | Verdict | Key numbers |
| --- | --- | --- | --- | --- |
| fluent-bit | w11141451 | 9/9 | PASS | 30/30 tail lines (INFO 20, WARN 7, ERROR 3), 10/10 syslog with host/ident/pid |
| vector | w11141455 | 8/8 | PASS | 40/40 lines, status 200:32 404:6 500:2, routes 20/20; 12/12 syslog INFO 8 / WARNING 3 / ERR 1 |
| prometheus-scrape | w11141457 | 10/10 | PASS | orders paid 42 / failed 3, queue 7, histogram 10 / 4.5 / p50 0.4, MemTotal = host, 24 CPUs, relabel keep-list honoured |
| rabbitmq-propagation | w11141507 | 12/13 | PASS with known defect | RED 20/0 and 20/4, 20/20 traces cross the queue, messaging edge 20 calls / 4 errors, logs 16 INFO / 4 ERROR all correlated; extra status-only `Error` group x4 (platform #64) |
| collector-pipeline | w11141512 | 9/9 | PASS | 15/30 traces kept (exactly orders 0..14), header deleted, e-mail SHA-256, card `****`, 40/40 logs delivered after a 30 s outage, no duplicates |
| llm-genai | w11141509 | 9/10 | PASS with product bug | 15 calls, 18000/4500 tokens, $0.0315 exact, error rate 2/15; per-model view splits gpt-5-mini into snapshot and alias rows (**platform #111**, new) |
| db-clients | w11141515 | 9/10 | PASS with known defect | RED 13/1, 5 Postgres + 16 Redis spans, edges `postgresql:shop` 5/1 and `redis` 16/0; one failure counted twice in its error group (platform #64) |
| cron-heartbeats | w11141526 | 9/10 | PASS with product bug | 5/5 short-lived runs traced, 1 error, logs 4/1, heartbeat ok -> firing; Python's default `Python-urllib` User-Agent gets 403 from Cloudflare on pings and ingest (**platform #113**, new) |
| beyla-python | w11141526 | 6/6 | PASS | RED 25/5, 20 /work + 5 /error traces with CLIENT call, server metric 200:20 500:5, client metric 20 |

Test-side fixes made while running (not product defects): Fluent Bit needs
`logs_body_key_attributes: true` to keep the syslog header fields; syslog
timestamps must be current (the query windows are relative); `/api/errors`
answers a plain array; the pika instrumentation nests two PRODUCER spans per
publish (instrumentation behaviour).
