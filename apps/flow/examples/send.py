"""Send the local fixture to the isolated lab and verify an actual Flink result."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

base = os.environ.get("POC_URL", "http://127.0.0.1:18787")
rows = json.loads(Path(__file__).with_name("telemetry.json").read_text())
sql = "SELECT event_id, service, duration_ms / 1000 AS duration_s FROM telemetry WHERE status_code >= 500"
request = Request(base + "/api/run", data=json.dumps({"sql": sql, "rows": rows}).encode(), headers={"Content-Type": "application/json"})
with urlopen(request, timeout=55) as response:
    result = json.load(response)
assert result["rows"] == [{"event_id": "evt-error", "service": "checkout-api", "duration_s": 0.6}], result
assert result["job_id"], result
print(json.dumps(result, indent=2, ensure_ascii=False))
