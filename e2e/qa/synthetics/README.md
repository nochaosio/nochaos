# synthetics: synthetic probes (blackbox_exporter style), on the local stack (2026-11-06)

**Goal:** prove the new synthetic probes feature (the platform's `docs/synthetics.md`):
the four probers (HTTP, TCP, ICMP, DNS) against real targets, custom modules (headers,
expressions on the body and headers, TCP dialogue, secrets), scheduling, visibility (uptime,
phases, incidents, certificate), alerts, the `module.synthetics` feature flag and the whole UI.

**Where:** local stack (`make dev MODULES=apm,alerts,synthetics` on branch `feat/synthetics-probes`),
account `alice` (Pro plan: 30 s minimum interval, 30 probes). Production was not touched.
Locally the prober accepts private targets (`ALLOW_PRIVATE_TARGETS`), so it can probe the stack's
own services (portal, mailpit, postgres); in the cluster they are refused (unit tests of the guard).

**How to run:**

```sh
OOP_URL=http://localhost:18080 OOP_ACCOUNT=login OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
  OOP_DEV_DIR=<platform checkout>/.dev OUT_DIR=qa/synthetics/results node qa/synthetics/test.mjs
# KEEP=1 keeps the probes at the end (to build up history)
```

## Desk test

| # | Input | Expected | Result |
| --- | --- | --- | --- |
| S1 | `/api/me` | `modules.synthetics = true` (flag on in the local stack) | PASSED |
| S2 | `GET /api/probe-modules` | 7 built-in modules | PASSED |
| S3, S4 | HTTP module `qa-portal-spa` (Accept header, body must contain `<div id="root">`, Content-Type must match `^text/html`); TCP module `qa-smtp-banner` (expects `^220`, sends EHLO, expects `^250`, sends QUIT) | 201 | PASSED |
| S5 | module with a basic auth password and a proxy with credentials; list | response shows `********`, without `hunter2` or the proxy password | PASSED |
| S6, S7 | module named `http_2xx`; expression `(` | 400 with the reason | PASSED |
| S8 | Test (unsaved) of `https://example.com` with `http_2xx` | 200, DNS, connect, TLS, server and transfer phases, certificate expiry | PASSED (TLS 1.3, cert valid until 2026-12-25) |
| S9 | Test of a module being edited (SMTP dialogue) against `mailpit:1025` | success, last line read `250 SMTPUTF8` | PASSED |
| S10 | 8 probes: example.com (HTTP), example.com:443 (TLS), 1.1.1.1 (ICMP), example.com (DNS A), local portal (custom module), mailpit SMTP (dialogue), 404 page, closed port | 201 each, target normalized | PASSED |
| S11, S12 | "2 failures in a row" alert on the broken probe; uptime < 99% alert on the healthy one | 201 | PASSED |
| S13 to S15 | 10 s interval; TCP without a port; nonexistent module | 400 with a clear message | PASSED |
| S16 | delete a module in use | 400 "the module is used by probes" | PASSED |
| S17 | wait for the scheduler | the 6 healthy probes go up | PASSED |
| S18, S19 | 404 page; closed port | down with `status 404, expected 2xx` and `connection refused` | PASSED |
| S20, S21 | TLS probe; list summary | certificate expiry; strip of the latest checks, 100% uptime | PASSED |
| S22, S23 | detail of the broken probe; of the healthy one | 1 open incident and 0% uptime; buckets with the average of each phase | PASSED |
| S24, S25 | ICMP result; DNS result | 3 of 3 replies with RTT; NOERROR with the A records | PASSED |
| S26, S27 | Run now; Pause | new result saved; probe paused | PASSED |
| S28 | alerter (60 s cycle) | alert of the broken probe `firing` | PASSED |
| U1 to U3 | Probes page | down probes first, menu with the Synthetics workspace, filter `team=web` leaves 2 rows | PASSED |
| U4, U5 | New probe through the UI: Test, then Create with "Alert me after 2 failures" | result with the phase bar; probe and alert created | PASSED |
| U6 to U9 | probe page (broken, healthy, ICMP, DNS) | incident strip, KPIs, availability, charts, expanded check | PASSED |
| U10 to U12 | Probe modules page: edit the TCP module and test it live; duplicate `http_2xx` | test with the last line read; full HTTP form (proxy, auth, TLS, expressions) | PASSED |
| U14 | browser console on the probe pages | no JavaScript error | PASSED |
| F1 to F3 | turn `module.synthetics` off in the local flagd | probes API 404 "this module is turned off", `/api/me` with false, menu without Synthetics, `/probes` goes back to home | PASSED |
| F5 | turn it back on | API answers again | PASSED |

**Result: 53/53 checks passed** (final run in 90 s).

Outside this script, on the platform: unit tests of the probers against local servers (HTTP with
redirect, basic auth, POST, self-signed TLS, HTTP proxy with and without credentials; TCP with dialogue,
TLS and CONNECT proxy; DNS with a fake server; real ICMP on 127.0.0.1; timeout), the SSRF guard
(private, loopback, link-local, metadata 169.254.169.254, IPv6 ULA and IPv4-mapped, private
proxy, private DNS server), module and target validation, secrets, probe alert evaluation
and an integration test of the store on PostgreSQL (isolation between accounts, plan limit, single claim
per interval, incidents, history reset when the target changes). `make check` and the whole
integration suite (`-tags integration ./internal/...`) passed.

**Regression:** the `suites/ui` suite against the same stack scored 111/115. The 4 failures come from the partial stack,
and the alert editor already made the same call before the change: the events module is off
(`/api/events/facets` 404 on `/alerts/new`) and the demo account does not exist locally (2 checks and the end
of the suite).

## Case matrix (matrix.mjs)

A lab of targets with known behaviour (`lab/main.go`, container `oop-dev-lab` on the stack's
network, name `lab`): HTTP and HTTPS (10-day self-signed certificate) with status codes, redirects,
basic and bearer auth, slowness, a 2 MB body, request echo; HTTP proxy with credentials (forward and
CONNECT); SOCKS5 proxy; "Redis" (PING/+PONG); "SMTP"; its own DNS over UDP and TCP (A, AAAA, MX, TXT,
CNAME, NXDOMAIN, REFUSED, empty answer, silent server). Plus public targets (example.com,
1.1.1.1, 8.8.8.8, gmail.com MX).

```sh
(cd qa/synthetics/lab && CGO_ENABLED=0 go build -o /tmp/probelab .)
docker run -d --name oop-dev-lab --network oop-dev_default --network-alias lab -v /tmp/probelab:/probelab:ro alpine:3 /probelab
OOP_URL=http://localhost:18080 OOP_ACCOUNT=login OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
  OUT_DIR=qa/synthetics/results/matrix node qa/synthetics/matrix.mjs
```

| Phase | Cases | Result |
| --- | --- | --- |
| Test, HTTP | 47: status 2xx/4xx/5xx, status list, redirect followed, not followed and in a loop, POST/PUT/DELETE with a body, header sent, Host, User-Agent, right and wrong basic and bearer, body expressions (matches, does not match, must not match), required headers (wrong value, missing), timeout, body over 1 MB, HEAD, self-signed TLS rejected and accepted (10-day validity measured), fail_if_ssl and fail_if_not_ssl, SNI, proxy with and without credentials, HTTPS through CONNECT, SOCKS5, proxy down, nonexistent host, closed port, IPv6 only, public site | 47/47 |
| Test, TCP | 13: connect, closed port, right and wrong Redis dialogue, full SMTP, TLS accepted and rejected, TLS on a port without TLS, through CONNECT and SOCKS5, proxy without credentials, silent port, public TLS | 13/13 |
| Test, ICMP | 7: stack host, 5 packets, 1000-byte payload, address with no reply, public resolver, zero loss required, nonexistent host | 7/7 |
| Test, DNS | 18: A, expression that matches and that does not, AAAA, MX, TXT, CNAME, NXDOMAIN refused and accepted, REFUSED, no answer with and without fail_if_no_answer, silent server over UDP and TCP, TCP, public names, server down | 18/18 |
| Validation | 14 inputs refused with 400 before any connection (method, regex, line break in a header, basic and bearer together, ftp proxy, ftp target, credentials in the URL, TCP without a port, empty step, count 50, ICMP with a port, AXFR type, invalid rcode, unknown prober) | 14/14 |
| Scheduler | 9 custom modules saved (one per combination: JSON with headers, basic auth, through a proxy, self-signed, Redis, SMTP, 5 pings, DNS A with an expression, MX over TCP), probes every 30 s | 2 green checks each |
| Outage | lab off the network (`docker network disconnect`) for ~3 min: the 9 probes go down with each prober's error, the Redis alert fires; back on: all go up, each with 1 closed incident as long as the outage, the alert resolves (history ok, firing, ok) | all |
| Limit and load | fill the plan (30 probes) with slow probes (2 s each): the 31st gets 409; all run within one interval and a half | ok |

**Result: 162/162.** Full table: `results/matrix/matrix.md` (and `matrix.json`).

**Bug found by the matrix and fixed:** a probe created through the API without the `enabled` field
was born paused (the portal always sends the field, which is why the e2e did not catch it). Now creating without the field
runs the probe, and editing without the field keeps the state; there is a unit test
(`TestDecodeProbeEnabled`). Two adjustments were in the script itself: `docker pause` does not stop
ping (the kernel answers, the prober was right), so the outage became a network disconnect; and the
alert history fields are `from`/`to`. Also in the UI: the probe charts now cover the whole
selected period (with a single bucket the axis advanced into the future).

## Evidence (results/)

- `u1-probes-kpis.png`, `u1-probes-list.png`: KPIs and list with the strip of the latest 30 checks.
- `u3-filter-label.png`: filter by label.
- `u4-new-probe-test.png`: new probe form with the Test result.
- `u6-detail-broken-header.png`, `u6-detail-broken-incidents.png`: probe down, open incident.
- `u7-*.png`: healthy probe (KPIs, availability, response time and phases).
- `u8-detail-check-expanded.png`, `u9-icmp-check.png`, `u9-dns-check.png`: expanded check per prober.
- `u10-modules.png`, `u11-module-editor-tcp-test.png`, `u12-module-editor-http.png`: modules.
- `u13-alert-firing.png`: probe alert fired.
- `f3-menu-flag-off.png`, `f4-page-flag-off.png`: flag off.
- `history-*.png`: list and probe pages with ~45 min of history, including the simulated
  Mailpit outage (2 min) and the lab outage.
- `matrix/m1..m4-*.png`: matrix probes after the outage, Redis detail, resolved alert, alert list.

## Production (2026-11-06)

`module.synthetics` on only for the indie-rum account (`dpled95p`, Starter plan: 10 probes,
60 s minimum interval), platform commit bc477fb. Script `prod.mjs` (public targets only):

```sh
OOP_URL=https://nochaos.io OOP_ACCOUNT=login OOP_LOGIN=indie-rum OOP_PASSWORD=... \
  OUT_DIR=qa/synthetics/results/prod node qa/synthetics/prod.mjs     # CLEAN=1 deletes the "QA " probes
```

| Phase | Cases | Result |
| --- | --- | --- |
| Flag and modules | `/api/me` with synthetics true, 7 built-in modules | ok |
| Test | HTTP example.com (200, phases, certificate), TLS 443, ICMP 1.1.1.1, DNS A, 404 page (expected failure) | 5/5 |
| SSRF in the cluster | metadata 169.254.169.254, 10.96.0.1, 127.0.0.1, `gitea.oop-platform.svc`, `oop-pg-rw.oop-platform.svc`, 192.168.100.43: all refused with "address is private or reserved" | 6/6 |
| Scheduler | 5 probes every 60 s, 2 checks each by the cluster prober; 4 up, the 404 page down with an open incident; certificate expiry; phases in the buckets; ICMP 3 of 3 | ok |
| Run now and alert | run now through the API; "2 failures in a row" alert firing | ok |
| UI | list and detail pages (`results/prod/p-*.png`) | ok |

**Result: 36/36.** The 5 "QA " probes and the alert stayed on the account to build up history.

**General release (2026-11-06):** after the run above, `module.synthetics` was set to `on` for
every account (platform 9da28ed). Checked in production with aurora-shop, boutique-k8s,
mythical-events, petclinic-java, indie-rum and the demo: `/api/me` with synthetics true, `/api/probes`
200 and Test of example.com ok. Per-plan limits seen: 10 probes every 60 s (Starter), 30 every
30 s (mythical-events), 90 every 30 s (aurora-shop, boutique-k8s). Prober with no errors or restarts.
