# Nightly-backup style job: starts, does its work in a root span, logs, pings
# its heartbeat when it succeeds and exits. JOB_FAIL=1 makes it fail (error
# span, exit 1, no ping). opentelemetry-instrument flushes on exit.
import logging, os, sys, time, urllib.request
from opentelemetry import trace
from opentelemetry.trace import Status, StatusCode
logging.basicConfig(level=logging.INFO)
log = logging.getLogger("backup")
tracer = trace.get_tracer("backup-job")
n, fail = os.environ["JOB_N"], os.environ.get("JOB_FAIL") == "1"
with tracer.start_as_current_span("backup run", attributes={"job.name": "nightly-backup", "job.run": int(n)}) as sp:
    with tracer.start_as_current_span("dump database"):
        time.sleep(0.2)
    with tracer.start_as_current_span("upload to bucket") as up:
        time.sleep(0.1)
        if fail:
            e = RuntimeError("bucket unreachable")
            up.record_exception(e); up.set_status(Status(StatusCode.ERROR, str(e)))
            sp.set_status(Status(StatusCode.ERROR, str(e)))
            log.error("tw-cron run %s failed: bucket unreachable", n)
    if not fail:
        log.info("tw-cron run %s ok", n)
        # An explicit User-Agent: Cloudflare refuses the default "Python-urllib/x" (platform #113).
        urllib.request.urlopen(urllib.request.Request(os.environ["HB_URL"], method="POST", headers={"User-Agent": "nightly-backup/1.0"}), timeout=10)
sys.exit(1 if fail else 0)
