# Uninstrumented Python app (stdlib only, no OpenTelemetry anywhere):
#   GET /work   calls the inventory service over HTTP, answers 200
#   GET /error  answers 500
# Beyla (eBPF) observes it from outside.
import os, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROLE = os.environ.get("ROLE", "api")
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        code = 200
        if ROLE == "api" and self.path.startswith("/work"):
            urllib.request.urlopen("http://inventory:8081/stock", timeout=5).read()
        elif self.path.startswith("/error"):
            code = 500
        body = b"ok\n" if code == 200 else b"boom\n"
        self.send_response(code); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
ThreadingHTTPServer(("0.0.0.0", 8080 if ROLE == "api" else 8081), H).serve_forever()
