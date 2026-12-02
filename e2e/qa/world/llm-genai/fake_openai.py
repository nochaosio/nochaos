# OpenAI-compatible fake: /v1/chat/completions answers with fixed usage per
# model (gpt-5-mini: 1200 in / 300 out, gpt-5: 2000 in / 500 out) and a 429
# when the prompt asks for it. The response model is a dated snapshot, like
# the real API.
import json, time
from http.server import BaseHTTPRequestHandler, HTTPServer
USAGE = {"gpt-5-mini": (1200, 300, "gpt-5-mini-2025-08-07"), "gpt-5": (2000, 500, "gpt-5-2025-08-07")}
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = req["messages"][-1]["content"]
        if "RATE_LIMIT" in prompt:
            body = json.dumps({"error": {"message": "Rate limit reached", "type": "requests", "code": "rate_limit_exceeded"}}).encode()
            self.send_response(429); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body); return
        pin, pout, snap = USAGE[req["model"]]
        time.sleep(0.05)
        body = json.dumps({"id": "chatcmpl-tw", "object": "chat.completion", "created": int(time.time()), "model": snap,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": pin, "completion_tokens": pout, "total_tokens": pin + pout}}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(("0.0.0.0", 8000), H).serve_forever()
