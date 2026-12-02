# Instrumentação MANUAL com o SDK: providers, spans SERVER/CLIENT, propagação
# W3C, métricas e logs configurados no código (sem opentelemetry-instrument).
import logging, os, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import requests
from opentelemetry import trace, metrics, propagate
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry._logs import set_logger_provider
from opentelemetry.trace import SpanKind, Status, StatusCode

res = Resource.create()  # OTEL_SERVICE_NAME / OTEL_RESOURCE_ATTRIBUTES
tp = TracerProvider(resource=res); tp.add_span_processor(BatchSpanProcessor(OTLPSpanExporter())); trace.set_tracer_provider(tp)
mp = MeterProvider(resource=res, metric_readers=[PeriodicExportingMetricReader(OTLPMetricExporter())]); metrics.set_meter_provider(mp)
lp = LoggerProvider(resource=res); lp.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter())); set_logger_provider(lp)
logging.basicConfig(level=logging.INFO)
logging.getLogger().addHandler(LoggingHandler(level=logging.INFO, logger_provider=lp))
log = logging.getLogger("qa")

tracer = trace.get_tracer("qa.manual")
meter = metrics.get_meter("qa.manual")
reqs = meter.create_counter("qa.requests", description="requisições por rota")
dur = meter.create_histogram("qa.request.duration", unit="ms")

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        u = urlparse(self.path); i = parse_qs(u.query).get("i", ["0"])[0]
        ctx = propagate.extract(dict(self.headers))
        t0 = time.time()
        with tracer.start_as_current_span(f"GET {u.path}", context=ctx, kind=SpanKind.SERVER,
                attributes={"http.request.method": "GET", "http.route": u.path, "url.path": u.path}) as sp:
            code = 200
            try:
                if u.path == "/work":
                    with tracer.start_as_current_span("GET", kind=SpanKind.CLIENT, attributes={"http.request.method": "GET", "server.address": "qa-langs-downstream", "url.full": "http://qa-langs-downstream/"}) as c:
                        h = {}; propagate.inject(h)
                        rr = requests.get("http://qa-langs-downstream/", headers=h, timeout=5)
                        c.set_attribute("http.response.status_code", rr.status_code)
                    log.info("qa-work ok i=%s", i)
                elif u.path == "/error":
                    log.error("qa-work failed i=%s", i)
                    raise RuntimeError(f"qa boom python-manual i={i}")
                else:
                    code = 404
            except Exception as e:
                code = 500
                sp.record_exception(e); sp.set_status(Status(StatusCode.ERROR, str(e)))
            sp.set_attribute("http.response.status_code", code)
            reqs.add(1, {"http.route": u.path, "http.response.status_code": code})
            dur.record((time.time() - t0) * 1000, {"http.route": u.path})
            self.send_response(code); self.end_headers(); self.wfile.write(b"ok" if code == 200 else b"error")

if __name__ == "__main__":
    try:
        ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()
    except KeyboardInterrupt:
        pass
