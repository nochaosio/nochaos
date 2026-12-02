# Sends known OTLP/JSON to the local collector (no SDK: exact control).
#   gen.py traces   30 one-span traces: 10 ERROR, 20 OK (5 of them sample.keep=true),
#                   each with user.email, an Authorization header attribute and a card number
#   gen.py logs     40 log records, 1 per request (the exporter's endpoint is down meanwhile)
import json, os, random, sys, time, urllib.request
run, svc = os.environ["RUN_ID"], os.environ["SVC"]
def post(path, body):
    r = urllib.request.urlopen(urllib.request.Request(f"http://collector:4318{path}", json.dumps(body).encode(), {"Content-Type": "application/json"}), timeout=10)
    assert r.status == 200, r.status
res = {"attributes": [{"key": "service.name", "value": {"stringValue": svc}}]}
now = time.time_ns()
if sys.argv[1] == "traces":
    for i in range(30):
        err, keep = i < 10, 10 <= i < 15
        attrs = {"user.email": f"cliente{i}@example.com", "http.request.header.authorization": "Bearer sk_live_secret", "payment.card": "4111111111111111",
                 "http.route": "/pay", "http.request.method": "POST", "order.n": str(i)}
        if keep: attrs["sample.keep"] = "true"
        span = {"traceId": "%032x" % random.getrandbits(128), "spanId": "%016x" % random.getrandbits(64), "name": "POST /pay", "kind": 2,
                "startTimeUnixNano": str(now - 2_000_000_000 + i * 1000), "endTimeUnixNano": str(now - 1_950_000_000 + i * 1000),
                "attributes": [{"key": k, "value": {"stringValue": v}} for k, v in attrs.items()],
                "status": {"code": 2, "message": "card declined"} if err else {"code": 1}}
        post("/v1/traces", {"resourceSpans": [{"resource": res, "scopeSpans": [{"scope": {"name": "tw"}, "spans": [span]}]}]})
    print("sent 30 traces", flush=True)
else:
    for i in range(40):
        rec = {"timeUnixNano": str(time.time_ns()), "severityText": "INFO", "body": {"stringValue": f"tw-col-outage {run} record {i}"}}
        post("/v1/logs", {"resourceLogs": [{"resource": res, "scopeLogs": [{"scope": {"name": "tw"}, "logRecords": [rec]}]}]})
        time.sleep(0.1)
    print("sent 40 logs", flush=True)
