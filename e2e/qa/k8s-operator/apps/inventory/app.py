# Inventory (Flask + SQLite) without OpenTelemetry code: the Operator injects
# opentelemetry-instrument via PYTHONPATH (sitecustomize).
import logging, sqlite3
from flask import Flask, request

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("inventory")
app = Flask(__name__)
db = sqlite3.connect(":memory:", check_same_thread=False)
db.execute("create table stock(sku text primary key, qty int)")
db.execute("insert into stock values ('42', 7)")

@app.get("/stock")
def stock():
    sku = request.args.get("sku", "42")
    qty = db.execute("select qty from stock where sku = ?", (sku,)).fetchone()[0]
    log.info("qa-op stock checked sku=%s qty=%s", sku, qty)
    return {"sku": sku, "qty": qty}

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
