# Flask sem nenhum código OpenTelemetry: tudo vem do opentelemetry-instrument.
import logging, os
import redis, requests
from flask import Flask, request

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("qa")
app = Flask(__name__)
r = redis.Redis(host=os.getenv("REDIS_HOST", "qa-langs-redis"))

@app.get("/work")
def work():
    i = request.args.get("i", "0")
    requests.get("http://qa-langs-downstream/", timeout=5)
    r.incr("qa:python:auto")
    log.info("qa-work ok i=%s", i)
    return {"ok": True, "i": i}

@app.get("/error")
def error():
    i = request.args.get("i", "0")
    log.error("qa-work failed i=%s", i)
    raise RuntimeError(f"qa boom python i={i}")

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
