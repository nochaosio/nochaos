# A legacy app that only exposes Prometheus /metrics (no OTel): fixed, known values.
from http.server import BaseHTTPRequestHandler, HTTPServer
BODY = """# HELP shop_orders_total Orders by final status.
# TYPE shop_orders_total counter
shop_orders_total{status="paid"} 42
shop_orders_total{status="failed"} 3
# HELP shop_queue_depth Jobs waiting in the queue.
# TYPE shop_queue_depth gauge
shop_queue_depth 7
# HELP shop_checkout_seconds Checkout latency.
# TYPE shop_checkout_seconds histogram
shop_checkout_seconds_bucket{le="0.1"} 2
shop_checkout_seconds_bucket{le="0.5"} 6
shop_checkout_seconds_bucket{le="1"} 9
shop_checkout_seconds_bucket{le="+Inf"} 10
shop_checkout_seconds_sum 4.5
shop_checkout_seconds_count 10
# HELP shop_build_info Build metadata.
# TYPE shop_build_info gauge
shop_build_info{version="3.2.1",commit="abc123"} 1
"""
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/metrics":
            self.send_response(404); self.end_headers(); return
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(BODY.encode())
    def log_message(self, *a): pass
HTTPServer(("0.0.0.0", 9100 + 10), H).serve_forever()
