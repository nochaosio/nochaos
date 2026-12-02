#!/usr/bin/env python3
"""make dev-populate: data on every page of the menu for one account.

Idempotent: run it again at any time. For ACCOUNT (default apolzek):
  * telemetry: a loadgen of its own for each environment (production with
    hosts, Kubernetes, browser sessions and AI traces; staging with a smaller
    trickle), next to the make dev loadgen;
  * configuration, applied as code (POST /api/config/apply): SLOs, alert
    rules, heartbeats, synthetic probes, an e-mail channel and a notebook;
  * through the REST API: service catalog entries and one open incident;
  * a heartbeat pinger, so heartbeats stay green (one is left silent on
    purpose to show a firing one);
  * the Telemetry flow lab (apps/flow), when Docker can build it.

Flink-backed pages (errors, log patterns, failure patterns, deployments,
SLO burn) need make dev STREAM=1; anomalies need about an hour of data.
Usage: python3 dev/populate.py [account] [password] (or make dev-populate ACCOUNT=... PASSWORD=...)
"""
import http.cookiejar
import json
import os
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = os.environ.get("OOP_DEV_APP_URL", "http://localhost:18080").rstrip("/")
NETWORK = os.environ.get("OOP_DEV_NETWORK", "nochaos-dev_default")
IMAGE = os.environ.get("OOP_DEV_SERVICES_IMAGE", "oop/services:dev")
PINGER_IMAGE = os.environ.get("OOP_DEV_PINGER_IMAGE", "redis:8-alpine")  # any image with sh and wget

ACCOUNT = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("ACCOUNT", "apolzek")
PASSWORD = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("PASSWORD", f"{ACCOUNT}-password-123")

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(APP + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with opener.open(req, timeout=30) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw.decode(errors="replace")


def step(msg):
    print(f"  - {msg}", flush=True)


def docker(*args, check=False):
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=check)


def running(name):
    out = docker("ps", "--filter", f"name=^{name}$", "--format", "{{.Names}}").stdout.strip()
    return out == name


def ensure_env(name):
    st, envs = call("GET", "/api/environments")
    if any(e["name"] == name for e in envs or []):
        return
    st, body = call("POST", "/api/environments", {"name": name})
    if st not in (200, 201):
        raise SystemExit(f"cannot create environment {name}: {st} {body}")


def ingest_key(env):
    """A key of this script for env, kept in .dev/populate-<account>-<env>.key."""
    path = ROOT / ".dev" / f"populate-{ACCOUNT}-{env}.key"
    if path.exists():
        key = path.read_text().strip()
        st, toks = call("GET", "/api/tokens")
        if any(t.get("display") and key.startswith(t["display"]) and not t.get("revoked_at") for t in toks or []):
            return key
    st, body = call("POST", "/api/tokens", {"environment": env})
    if st == 409:
        step(f"no free ingestion key in {env} (3 active): revoke one in Settings > API keys to send there")
        return None
    if st not in (200, 201) or not isinstance(body, dict) or not body.get("plain"):
        raise SystemExit(f"cannot create an ingestion key for {env}: {st} {body}")
    path.write_text(body["plain"] + "\n")
    path.chmod(0o600)
    return body["plain"]


def loadgen(env, key, extra):
    if not key:
        return
    name = f"nochaos-dev-loadgen-{ACCOUNT}-{env}"
    if running(name):
        step(f"{name} already sending")
        return
    docker("rm", "-f", name)
    args = ["run", "-d", "--name", name, "--network", NETWORK, "--restart", "unless-stopped", "--entrypoint", "/usr/local/bin/loadgen", IMAGE,
            "-endpoint=http://edge:4318", f"-tokens={key}", f"-env={env}", "-duration=0", *extra]
    out = docker(*args)
    if out.returncode:
        raise SystemExit(f"cannot start {name}: {out.stderr.strip()}")
    step(f"{name} started")


CONFIG = """
apiVersion: nochaos.io/v1
kind: NotificationChannel
metadata: {name: populate-oncall-email}
spec: {kind: email, name: On-call e-mail, url: "%(email)s", min_severity: warning, enabled: true}
---
apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: checkout-availability}
spec: {name: Checkout availability, environment: production, service: checkout, operation: "*", sli: availability, objective: 0.99, window_days: 28}
---
apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: frontend-latency}
spec: {name: Frontend latency under 1 s, environment: production, service: frontend, operation: "*", sli: latency, latency_threshold_ms: 1000, objective: 0.95, window_days: 7}
---
apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: cart-availability}
spec: {name: Cart availability, environment: production, service: cart, operation: "*", sli: availability, objective: 0.995, window_days: 28}
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: checkout-error-rate}
spec: {name: Checkout error rate above 5 %%, kind: apm, config: {service: checkout, metric: error_rate}, op: ">", threshold: 0.05, window_s: 300, for_s: 60, severity: critical, enabled: true, channels: [populate-oncall-email]}
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: payment-latency}
spec: {name: Payment p95 above 1 s, kind: apm, config: {service: payment, metric: latency_p95}, op: ">", threshold: 1000, window_s: 300, for_s: 60, severity: warning, enabled: true, channels: [populate-oncall-email]}
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: error-logs-spike}
spec: {name: Error logs spike, kind: logs, config: {query: "level:=\\"error\\""}, op: ">", threshold: 50, window_s: 300, for_s: 0, severity: warning, enabled: true}
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: checkout-slo-burn}
spec: {name: Checkout SLO burning, kind: slo, config: {slo: checkout-availability, metric: page}, window_s: 300, severity: critical, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Heartbeat
metadata: {name: nightly-backup}
spec: {name: Nightly backup, slug: nightly-backup, window_s: 120, for_s: 0, severity: critical, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Heartbeat
metadata: {name: billing-export}
spec: {name: Billing export (silent on purpose), slug: billing-export, window_s: 120, for_s: 0, severity: warning, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Probe
metadata: {name: portal-api}
spec: {name: Portal API, target: "http://edge:8080/api/setup", module: http_2xx, interval_s: 60, timeout_s: 10, labels: {team: platform}, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Probe
metadata: {name: legacy-endpoint}
spec: {name: Legacy endpoint (fails on purpose), target: "http://edge:8080/api/legacy-gone", module: http_2xx, interval_s: 60, timeout_s: 10, labels: {team: payments}, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Notebook
metadata: {name: checkout-investigation}
spec:
  title: Checkout investigation
  range: 1h
  cells:
    - {kind: markdown, text: "Why does checkout fail every 20 minutes? The payment gateway times out, checkout retries and gives up."}
    - {kind: query, title: Errors by service, source: logs, query: "count() FROM logs WHERE level = 'error' BY service TIMESERIES", viz: line}
    - {kind: query, title: Slow spans, source: spans, query: "p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES", viz: line}
"""

CATALOG = {
    "checkout": {"team": "Payments", "owner": "ana", "tier": "tier1", "oncall": "payments-oncall", "language": "go", "description": "Orders and checkout flow"},
    "payment": {"team": "Payments", "owner": "bruno", "tier": "tier1", "oncall": "payments-oncall", "language": "java", "description": "Card and Pix payments through the gateway"},
    "cart": {"team": "Storefront", "owner": "carla", "tier": "tier2", "language": "node", "description": "Shopping cart"},
    "catalog": {"team": "Storefront", "owner": "diego", "tier": "tier2", "language": "python", "description": "Product catalog and search"},
    "frontend": {"team": "Web", "owner": "elisa", "tier": "tier1", "language": "typescript", "description": "Web shop"},
    "notification": {"team": "Platform", "owner": "fabio", "tier": "tier3", "language": "go", "description": "E-mail and push notifications"},
}


def apply_config():
    me_st, me = call("GET", "/api/me")
    doc = CONFIG % {"email": me["user"]["email"] if me_st == 200 else f"{ACCOUNT}@example.com"}
    st, body = call("POST", "/api/config/apply", {"format": "yaml", "document": doc})
    if st != 200:
        raise SystemExit(f"config apply failed: {st} {json.dumps(body)[:600]}")
    s = body.get("summary", {})
    step(f"configuration as code: {s.get('create', 0)} created, {s.get('update', 0)} updated, {s.get('unchanged', 0)} unchanged")


def catalog():
    for svc, entry in CATALOG.items():
        st, _ = call("PUT", f"/api/catalog/{svc}", {"service": svc, "lifecycle": "production", "runbook_url": f"https://runbooks.example.com/{svc}", "tags": ["demo"], **entry})
        if st >= 300:
            step(f"catalog {svc}: {st}")
    step(f"catalog: {len(CATALOG)} services described")


def incident():
    st, body = call("GET", "/api/incidents")
    items = body if isinstance(body, list) else (body or {}).get("items") or (body or {}).get("incidents") or []
    if any(i.get("title", "").startswith("Checkout failing") and i.get("status") != "resolved" for i in items):
        step("incident already open")
        return
    st, alerts = call("GET", "/api/alerts")
    ids = [a["id"] for a in alerts or [] if a.get("name", "").startswith("Checkout error rate")]
    st, body = call("POST", "/api/incidents", {"title": "Checkout failing on payment gateway timeouts", "severity": "sev2", "services": ["checkout", "payment"], "alert_ids": ids,
                                               "summary": "Payment gateway times out every 20 minutes; checkout retries and fails."})
    inc = (body or {}).get("incident", body) if isinstance(body, dict) else {}
    if st in (200, 201) and inc.get("id"):
        call("POST", f"/api/incidents/{inc['id']}/notes", {"text": "Gateway latency spikes match the failures; paging the payments team."})
        call("PUT", f"/api/incidents/{inc['id']}", {"status": "identified"})
        step("incident declared and marked identified")
    else:
        step(f"incident: {st} {body}")


def pinger():
    st, hbs = call("GET", "/api/heartbeats")
    hb = next((h for h in hbs or [] if h.get("name") == "Nightly backup"), None)
    token = (hb or {}).get("token") or (hb or {}).get("config", {}).get("token")
    if not token:
        step("heartbeat pinger skipped: no token for Nightly backup")
        return
    name = f"nochaos-dev-heartbeat-{ACCOUNT}"
    docker("rm", "-f", name)
    out = docker("run", "-d", "--name", name, "--network", NETWORK, "--restart", "unless-stopped", PINGER_IMAGE, "sh", "-c",
                 f"while true; do wget -q -O /dev/null --post-data='' http://edge:8080/api/heartbeats/{token}/ping; sleep 30; done")
    step("heartbeat pinger started (Nightly backup every 30 s)" if not out.returncode else f"pinger: {out.stderr.strip()}")


def flow_lab():
    """Starts the lab (apps/flow) and lets the API reach it on the dev network:
    the lab listens on 127.0.0.1:18787 only, which a container cannot reach."""
    up = False
    try:
        with urllib.request.urlopen("http://localhost:18787/", timeout=3):
            up = True
    except Exception:
        pass
    if not up:
        out = subprocess.run(["docker", "compose", "up", "-d", "--build"], cwd=ROOT / "apps" / "flow", capture_output=True, text=True)
        if out.returncode:
            step(f"telemetry flow lab not started: {out.stderr.strip()[-300:]}")
            return
    lab = docker("ps", "--filter", "label=com.docker.compose.service=gateway", "--filter", "label=com.docker.compose.project=nochaos-flow-lab", "--format", "{{.Names}}").stdout.strip().split("\n")[0]
    if not lab:
        step("telemetry flow lab: container not found")
        return
    docker("network", "connect", "--alias", "flow-lab", NETWORK, lab)  # already connected: harmless error
    envfile = ROOT / ".dev" / "env"
    want = "OOP_DEV_FLOW_URL=http://flow-lab:8080"
    text = envfile.read_text() if envfile.exists() else ""
    if want not in text:
        lines = [l for l in text.splitlines() if not l.startswith("OOP_DEV_FLOW_URL=")] + [want]
        envfile.write_text("\n".join(lines) + "\n")
        subprocess.run(["docker", "compose", "-f", str(ROOT / "dev" / "compose.yaml"), "--env-file", str(envfile), "up", "-d", "--no-deps", "api"], capture_output=True, text=True)
        step("API restarted to reach the flow lab on the dev network")
    step("telemetry flow lab up (:18787, and flow-lab:8080 for the API)")


def main():
    print(f"populate: account {ACCOUNT} on {APP}")
    st, body = call("POST", "/api/auth/login", {"login": ACCOUNT, "password": PASSWORD})
    if st != 200:
        raise SystemExit(f"sign-in failed for {ACCOUNT}: {st} {body}")
    for env in ("production", "staging"):
        ensure_env(env)
    loadgen("production", ingest_key("production"), ["-rps=1", "-traces=6", "-incidents", "-infra", "-events=true", "-rum=6", "-llm=12"])
    loadgen("staging", ingest_key("staging"), ["-rps=1", "-traces=2", "-events=true"])
    apply_config()
    catalog()
    incident()
    pinger()
    if os.environ.get("FLOW", "1") != "0":
        flow_lab()
    print("done. Errors, patterns, deployments and SLO burn need make dev STREAM=1; anomalies about an hour of data.")


if __name__ == "__main__":
    main()
