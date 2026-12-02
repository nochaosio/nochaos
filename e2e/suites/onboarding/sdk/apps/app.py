# 20 requests: a SERVER span each, a counter and a log line per request.
import logging
import time
from opentelemetry import metrics, trace

tracer = trace.get_tracer("nochaos-e2e")
orders = metrics.get_meter("nochaos-e2e").create_counter("e2e.sdk.orders", unit="{order}")
log = logging.getLogger("shop")
log.setLevel(logging.INFO)
for i in range(20):
    with tracer.start_as_current_span("GET /orders", kind=trace.SpanKind.SERVER,
                                      attributes={"http.request.method": "GET", "http.route": "/orders", "http.response.status_code": 200}):
        with tracer.start_as_current_span("SELECT orders", kind=trace.SpanKind.CLIENT, attributes={"db.system.name": "postgresql"}):
            time.sleep(0.01)
        orders.add(1, {"channel": "web"})
        log.warning("order %d processed", i)
time.sleep(3)  # one more metric export interval
print("done", flush=True)
