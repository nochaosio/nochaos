#!/usr/bin/env python3
"""Deterministic OTLP/JSON fixtures for the stream analytics end-to-end test
(tests/stream.sh). Standard library only.

Each scenario sends spans or logs of services whose names start with a run id,
so the counts the test reads back from the API belong to this run only:

  graph    <n> calls e2e-<run>-web -> e2e-<run>-api (CLIENT + SERVER pairs),
           <errors> of them failing, plus a database call per request
  version  service e2e-<run>-api at --version (SERVER spans only); the second
           version can carry the deprecated http.status_code (schema drift)
  retry    e2e-<run>-web calls e2e-<run>-api 3 times per request, failing
  logs     log records from a few templates for e2e-<run>-api

  stream_fixture.py --endpoint http://localhost:14318 --key oop_... --run abc graph --count 40 --errors 4
"""
import argparse
import json
import random
import sys
import time
import urllib.error
import urllib.request


def rid(n):
    return "".join(random.choice("0123456789abcdef") for _ in range(n * 2))


def attrs(d):
    out = []
    for k, v in d.items():
        if isinstance(v, bool):
            out.append({"key": k, "value": {"boolValue": v}})
        elif isinstance(v, int):
            out.append({"key": k, "value": {"intValue": str(v)}})
        else:
            out.append({"key": k, "value": {"stringValue": str(v)}})
    return out


def resource(service, version=None):
    a = {"service.name": service}
    if version:
        a["service.version"] = version
    return {"attributes": attrs(a)}


def span(trace, sid, parent, name, kind, start_ns, dur_ms, a, error=False, links=None):
    s = {
        "traceId": trace, "spanId": sid, "name": name, "kind": kind,
        "startTimeUnixNano": str(start_ns), "endTimeUnixNano": str(start_ns + int(dur_ms * 1e6)),
        "attributes": attrs(a), "status": {"code": 2 if error else 1},
    }
    if parent:
        s["parentSpanId"] = parent
    if links:
        s["links"] = links
    return s


SERVER, CLIENT, PRODUCER, CONSUMER = 2, 3, 4, 5


def post(args, path, body):
    req = urllib.request.Request(args.endpoint.rstrip("/") + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": "Bearer " + args.key})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                if r.status // 100 == 2:
                    return
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403):
                sys.exit(f"ingest refused the fixture: HTTP {e.code} {e.read()[:200]!r}")
        except OSError:
            pass
        time.sleep(1 + attempt)
    sys.exit("ingest unreachable")


def traces_body(groups):
    """groups: {(service, version): [spans]} -> ExportTraceServiceRequest JSON."""
    return {"resourceSpans": [
        {"resource": resource(svc, ver), "scopeSpans": [{"scope": {"name": "e2e"}, "spans": spans}]}
        for (svc, ver), spans in groups.items() if spans]}


def graph(args):
    web, api = f"e2e-{args.run}-web", f"e2e-{args.run}-api"
    now = time.time_ns() - 2_000_000_000
    groups = {(web, "1.0.0"): [], (api, args.version): []}
    for i in range(args.count):
        t, root, cl, srv, db = rid(16), rid(8), rid(8), rid(8), rid(8)
        fail = i < args.errors
        start = now + i * 1_000_000
        groups[(web, "1.0.0")].append(span(t, root, None, "GET /home", SERVER, start, 60,
                                           {"http.request.method": "GET", "http.route": "/home", "http.response.status_code": 500 if fail else 200}, fail))
        groups[(web, "1.0.0")].append(span(t, cl, root, "GET", CLIENT, start + 1_000_000, 40,
                                           {"http.request.method": "GET", "server.address": api, "http.response.status_code": 500 if fail else 200}, fail))
        groups[(api, args.version)].append(span(t, srv, cl, "GET /items", SERVER, start + 2_000_000, 30,
                                                {"http.request.method": "GET", "http.route": "/items", "http.response.status_code": 500 if fail else 200}, fail))
        groups[(api, args.version)].append(span(t, db, srv, "SELECT items", CLIENT, start + 3_000_000, 5,
                                                {"db.system.name": "postgresql", "db.namespace": "items", "db.operation.name": "SELECT"}))
    post(args, "/v1/traces", traces_body(groups))


def version(args):
    """SERVER spans of the api service at one version, spread over a few routes."""
    api = f"e2e-{args.run}-api"
    now = time.time_ns() - 2_000_000_000
    spans = []
    for i in range(args.count):
        fail = random.random() < args.error_rate
        route = ["/items", "/items/:id", "/cart"][i % 3]
        lat = random.lognormvariate(0, 0.3) * args.latency_ms
        status_key = "http.status_code" if args.deprecated else "http.response.status_code"
        spans.append(span(rid(16), rid(8), None, f"GET {route}", SERVER, now + i * 1_000_000, lat,
                          {"http.request.method": "GET", "http.route": route, status_key: 500 if fail else 200}, fail))
    post(args, "/v1/traces", traces_body({(api, args.version): spans}))


def retry(args):
    web, api = f"e2e-{args.run}-web", f"e2e-{args.run}-api"
    now = time.time_ns() - 2_000_000_000
    groups = {(web, "1.0.0"): [], (api, args.version): []}
    for i in range(args.count):
        t, root = rid(16), rid(8)
        start = now + i * 1_000_000
        groups[(web, "1.0.0")].append(span(t, root, None, "POST /pay", SERVER, start, 400,
                                           {"http.request.method": "POST", "http.route": "/pay", "http.response.status_code": 502}, True))
        for a in range(3):
            cl, srv = rid(8), rid(8)
            cs = start + (a * 100 + 1) * 1_000_000
            ca = {"http.request.method": "POST", "server.address": api, "peer.service": api, "http.response.status_code": 503}
            if a:
                ca["http.request.resend_count"] = a
            groups[(web, "1.0.0")].append(span(t, cl, root, "POST", CLIENT, cs, 90, ca, True))
            groups[(api, args.version)].append(span(t, srv, cl, "POST /charge", SERVER, cs + 1_000_000, 80,
                                                    {"http.request.method": "POST", "http.route": "/charge", "http.response.status_code": 503}, True))
    post(args, "/v1/traces", traces_body(groups))


TEMPLATES = [
    "order {n} created for user {u}",
    "cache miss for key product:{n}",
    "payment provider {p} answered in {n}ms",
]


def logs(args):
    api = f"e2e-{args.run}-api"
    now = time.time_ns()
    records = []
    for i in range(args.count):
        tpl = TEMPLATES[i % len(TEMPLATES)] if not args.new_template else "circuit open for provider {p} after {n} failures"
        body = tpl.format(n=random.randint(1, 99999), u=random.randint(1000, 9999), p=random.choice(["acme", "paybr"]))
        records.append({"timeUnixNano": str(now + i * 1000), "severityNumber": 9, "severityText": "INFO",
                        "body": {"stringValue": body}})
    post(args, "/v1/logs", {"resourceLogs": [{"resource": resource(api, args.version), "scopeLogs": [{"scope": {"name": "e2e"}, "logRecords": records}]}]})


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--endpoint", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--run", required=True)
    p.add_argument("scenario", choices=["graph", "version", "retry", "logs"])
    p.add_argument("--count", type=int, default=40)
    p.add_argument("--errors", type=int, default=0)
    p.add_argument("--version", default="1.0.0")
    p.add_argument("--error-rate", type=float, default=0.0)
    p.add_argument("--latency-ms", type=float, default=20.0)
    p.add_argument("--deprecated", action="store_true", help="send http.status_code instead of http.response.status_code")
    p.add_argument("--new-template", action="store_true")
    args = p.parse_args()
    {"graph": graph, "version": version, "retry": retry, "logs": logs}[args.scenario](args)


if __name__ == "__main__":
    main()
