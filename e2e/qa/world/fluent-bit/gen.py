# Writes a known application log file and sends known syslog messages (RFC 5424 over UDP).
import os, socket, time, datetime
run = os.environ["RUN_ID"]
levels = ["INFO"] * 20 + ["WARN"] * 7 + ["ERROR"] * 3          # 30 file lines
with open("/var/log/app/app.log", "a") as f:
    for i, lv in enumerate(levels):
        f.write(f"2026-11-14T12:00:{i:02d}Z level={lv} msg=\"tw-fb-file {run} order {i} processed\"\n")
        f.flush()
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
for i in range(10):                                              # 10 syslog messages, severity 3 (err) for the last 2
    pri = 8 * 1 + (3 if i >= 8 else 6)                           # facility user
    msg = f"<{pri}>1 {datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')} billing-host billing 42 - - tw-fb-syslog {run} invoice {i}"
    s.sendto(msg.encode(), ("fluent-bit", 5140))
    time.sleep(0.05)
print("sent 30 file lines + 10 syslog", flush=True)
