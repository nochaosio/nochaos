#!/usr/bin/env python3
"""Fake load of a large tenant for make dev: N services (default 1000) with
their own traffic, latency and error profile, a few calling others (so the
service map has edges), sent as OTLP/HTTP JSON every second.

About 3 % of the services are critical (errors above 5 %), 7 % degraded,
the rest healthy; rates follow a long tail like real fleets.
Usage: python3 dev/scale_load.py --key oop_... [--services 1000] [--endpoint http://localhost:14318]
"""
import argparse
import json
import math
import random
import time
import urllib.request

DOMAINS = ["orders", "billing", "search", "catalog", "users", "auth", "payments", "shipping", "inventory", "pricing", "reviews", "media",
           "notify", "reports", "ads", "geo", "fraud", "loyalty", "support", "analytics"]
KINDS = ["api", "worker", "gateway", "db-proxy", "cache", "scheduler", "consumer", "edge"]
ROUTES = ["GET /items", "POST /items", "GET /items/:id", "PUT /items/:id", "GET /health", "POST /checkout", "GET /search", "POST /events"]


def fleet(n, seed=7):
    rnd = random.Random(seed)
    out = []
    for i in range(n):
        name = f"{DOMAINS[i % len(DOMAINS)]}-{KINDS[(i // len(DOMAINS)) % len(KINDS)]}-{i:03d}"
        r = rnd.random()
        err = rnd.uniform(0.06, 0.2) if r < 0.03 else rnd.uniform(0.012, 0.045) if r < 0.10 else rnd.uniform(0, 0.004)
        out.append({
            "name": name,
            "rate": max(0.05, rnd.paretovariate(1.3) * 0.25),  # spans per second, long tail
            "err": err,
            "lat": rnd.lognormvariate(math.log(40), 0.8),       # median latency, ms
            "calls": rnd.sample(range(n), k=2) if rnd.random() < 0.3 else [],
        })
    return out


def hexid(rnd, n):
    return "".join(rnd.choice("0123456789abcdef") for _ in range(n * 2))


def span(rnd, trace, sid, parent, name, start_ns, dur_ms, kind, error):
    s = {"traceId": trace, "spanId": sid, "name": name, "kind": kind, "startTimeUnixNano": str(start_ns),
         "endTimeUnixNano": str(start_ns + int(dur_ms * 1e6)), "status": {"code": 2 if error else 1},
         "attributes": [{"key": "http.route", "value": {"stringValue": name.split(" ", 1)[-1]}}]}
    if parent:
        s["parentSpanId"] = parent
    return s


def tick(services, rnd, carry):
    now = time.time_ns()
    by_service = {}
    for i, sv in enumerate(services):
        carry[i] = carry.get(i, 0) + sv["rate"]
        while carry[i] >= 1:
            carry[i] -= 1
            trace, sid = hexid(rnd, 16), hexid(rnd, 8)
            dur = max(1, rnd.lognormvariate(math.log(sv["lat"]), 0.5))
            error = rnd.random() < sv["err"]
            route = rnd.choice(ROUTES)
            by_service.setdefault(sv["name"], []).append(span(rnd, trace, sid, None, route, now - int(dur * 1e6), dur, 2, error))
            for c in sv["calls"]:
                callee = services[c]
                cdur = max(1, dur * rnd.uniform(0.2, 0.7))
                csid = hexid(rnd, 8)
                by_service.setdefault(sv["name"], []).append(span(rnd, trace, csid, sid, "HTTP GET", now - int(dur * 1e6), cdur, 3, False))
                by_service.setdefault(callee["name"], []).append(span(rnd, trace, hexid(rnd, 8), csid, "GET /internal", now - int(dur * 1e6), cdur * 0.9, 2, rnd.random() < callee["err"]))
    resource = lambda n: {"attributes": [{"key": "service.name", "value": {"stringValue": n}}]}
    body = {"resourceSpans": [{"resource": resource(n), "scopeSpans": [{"spans": s}]} for n, s in by_service.items()]}
    return body, sum(len(s) for s in by_service.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--key", required=True)
    ap.add_argument("--services", type=int, default=1000)
    ap.add_argument("--endpoint", default="http://localhost:14318")
    a = ap.parse_args()
    services = fleet(a.services)
    rnd = random.Random()
    carry = {}
    sent = 0
    t0 = time.time()
    while True:
        start = time.time()
        body, n = tick(services, rnd, carry)
        req = urllib.request.Request(f"{a.endpoint}/v1/traces", data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {a.key}"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                status = r.status
        except Exception as e:  # keep going: a restart of the pipeline must not stop the load
            status = str(e)
        sent += n
        if int(time.time() - t0) % 30 == 0:
            print(f"{time.strftime('%H:%M:%S')} {n} spans this second, {sent} sent, last status {status}", flush=True)
        time.sleep(max(0, 1 - (time.time() - start)))


if __name__ == "__main__":
    main()
