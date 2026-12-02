"""ebpf-py: a plain Python HTTP server with NO OpenTelemetry at all.
Only OBI (eBPF) sees its requests. /rate sleeps 25 ms."""
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/rate'):
            time.sleep(0.025)
            body = json.dumps({'rate': 5.25}).encode()
            self.send_response(200)
        else:
            body = b'ok'
            self.send_response(200 if self.path == '/healthz' else 404)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


ThreadingHTTPServer(('0.0.0.0', 9102), Handler).serve_forever()
