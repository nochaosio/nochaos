# 40 JSON access-log lines (32 x 200, 6 x 404, 2 x 500) and 12 syslog messages (8 info, 3 warning, 1 err).
import json, os, socket, time, datetime
run = os.environ["RUN_ID"]
rows = [(200, "info")] * 32 + [(404, "warn")] * 6 + [(500, "error")] * 2
with open("/var/log/app/access.log", "a") as f:
    for i, (st, lv) in enumerate(rows):
        f.write(json.dumps({"level": lv, "status": st, "route": "/api/cart" if i % 2 else "/api/checkout", "msg": f"tw-vec-app {run} request {i} status {st}"}) + "\n")
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sev = [6] * 8 + [4] * 3 + [3]
for i, sv in enumerate(sev):
    s.sendto(f"<{8*3+sv}>1 {datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')} db-host postgres 7 - - tw-vec-syslog {run} checkpoint {i}".encode(), ("vector", 5140))
    time.sleep(0.05)
print("sent 40 app lines + 12 syslog", flush=True)
