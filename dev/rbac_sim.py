#!/usr/bin/env python3
"""Access profiles (RBAC per feature) simulation for make dev.

Creates the account "acme" on the Scale plan (50 seats), its access profiles
(five from a YAML document through configuration as code, one through the
REST API the Members page uses), then invites 20 people with different roles
and profiles; each one signs up, confirms the e-mail, joins with the token of
the invitation and gets the profile. Finally it signs in as each persona and
checks what their profile allows and refuses: PASS/FAIL per check, exit code
= failures. Idempotent: a second run reuses what exists.

Usage: python3 dev/rbac_sim.py [--app http://localhost:18080] [--mail http://localhost:18025]
"""
import argparse
import http.cookiejar
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

PASSWORD = "acme-password-123"
OWNER = "acme-owner"

# Profiles as code (kind AccessProfile). "only" lists what the profile
# opens; every other feature is set to none.
PROFILES_YAML = {
    "sre-oncall": ("SRE on-call", "Owns alerts and incidents; reads the telemetry.",
                   {"alerts": "write", "incidents": "write", "apm": "write", "slo": "write", "logs": "read", "metrics": "read",
                    "infrastructure": "read", "anomalies": "read", "deployments": "read", "catalog": "read"}),
    "backend-dev": ("Backend developer", "Builds services: APM, logs, metrics and dashboards; reads alerts.",
                    {"apm": "write", "logs": "write", "metrics": "write", "templates": "write", "notebooks": "write",
                     "alerts": "read", "slo": "read", "catalog": "read", "anomalies": "read", "events": "read"}),
    "frontend-dev": ("Frontend developer", "Web vitals and sessions; reads APM and logs.",
                     {"rum": "write", "replay": "write", "apm": "read", "logs": "read", "events": "read"}),
    "support": ("Support", "Looks at what a customer saw: logs, traces and session replays. Changes nothing.",
                {"logs": "read", "apm": "read", "rum": "read", "replay": "read"}),
    "product-analyst": ("Product analyst", "Business events, funnels and web usage.",
                        {"events": "read", "analytics": "write", "rum": "read", "metrics": "read", "notebooks": "write"}),
}
# Created through the REST API (what the Members page does).
PROFILES_REST = {
    "Contractor (logs only)": ("Reads logs of the services it works on, nothing else.", {"logs": "read"}),
    "Security auditor": ("Reads logs and schema changes for audits.", {"logs": "read", "schema": "read"}),
    "FinOps": ("Costs: AI spend and metrics usage.", {"llm": "read", "metrics": "read"}),
    "AI engineer": ("LLM observability and the MCP server.", {"llm": "write", "mcp": "write", "apm": "read", "logs": "read"}),
    "QA": ("Synthetic probes; reads alerts, APM and logs.", {"synthetics": "write", "alerts": "read", "apm": "read", "logs": "read"}),
}

# 20 invited people: username, role, profile name ("" = role only)
PEOPLE = [
    ("acme-ana", "admin", ""), ("acme-bruno", "admin", ""),
    ("acme-carla", "member", "SRE on-call"), ("acme-diego", "member", "SRE on-call"), ("acme-tiago", "member", "SRE on-call"),
    ("acme-elisa", "member", "Backend developer"), ("acme-fabio", "member", "Backend developer"),
    ("acme-gabi", "member", "Frontend developer"), ("acme-heitor", "member", "Frontend developer"),
    ("acme-iara", "viewer", "Support"), ("acme-joao", "viewer", "Support"),
    ("acme-karen", "viewer", "Product analyst"), ("acme-lucas", "viewer", "Product analyst"), ("acme-sara", "member", "Product analyst"),
    ("acme-marina", "member", "Security auditor"), ("acme-nico", "viewer", "FinOps"), ("acme-olga", "member", "AI engineer"),
    ("acme-pedro", "viewer", ""), ("acme-quezia", "member", "QA"), ("acme-rafa", "member", "Contractor (logs only)"),
]

# Checks: persona, method, path, body, expect "allow" (anything but 403/404
# from the access layer) or "deny" (403)
CHECKS = [
    ("acme-rafa", "GET", "/api/red/services?range=15m", None, "deny"),          # apm: none
    ("acme-rafa", "GET", "/api/logs/patterns?range=1h", None, "allow"),         # logs: read
    ("acme-rafa", "GET", "/api/events/search?range=1h", None, "deny"),          # events: none
    ("acme-carla", "POST", "/api/alerts", {"name": ""}, "allow"),               # alerts: write (422 for the empty name)
    ("acme-carla", "GET", "/api/funnels", None, "allow"),                       # core read (GET not a route: 405 ok)
    ("acme-carla", "POST", "/api/funnels", {"steps": []}, "deny"),              # analytics: none
    ("acme-elisa", "POST", "/api/alerts", {"name": ""}, "deny"),                # alerts: read
    ("acme-elisa", "GET", "/api/alerts", None, "allow"),
    ("acme-gabi", "GET", "/api/red/services?range=15m", None, "allow"),         # apm: read
    ("acme-gabi", "POST", "/api/alerts", {"name": ""}, "deny"),                 # alerts: none
    ("acme-gabi", "GET", "/api/rum/overview?range=1h", None, "allow"),          # rum: write
    ("acme-iara", "GET", "/api/rum/overview?range=1h", None, "allow"),          # support: rum read
    ("acme-iara", "GET", "/api/infra/hosts?range=1h", None, "deny"),            # infrastructure: none
    ("acme-karen", "GET", "/api/events/search?range=1h", None, "allow"),        # events: read
    ("acme-karen", "GET", "/api/red/services?range=15m", None, "deny"),         # apm: none
    ("acme-nico", "GET", "/api/logs/patterns?range=1h", None, "deny"),          # logs: none
    ("acme-pedro", "GET", "/api/red/services?range=15m", None, "allow"),        # viewer, role only
    ("acme-pedro", "POST", "/api/alerts", {"name": ""}, "deny"),                # viewer cannot write (role)
    ("acme-ana", "POST", "/api/profiles", {"name": "", "permissions": {}}, "allow"),  # admin manages profiles (422)
    ("acme-elisa", "POST", "/api/profiles", {"name": "x", "permissions": {}}, "deny"),  # members do not
]


class Client:
    def __init__(self, app):
        self.app = app
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, method, path, body=None, raw=False):
        data = None if body is None else (body.encode() if isinstance(body, str) else json.dumps(body).encode())
        req = urllib.request.Request(self.app + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with self.op.open(req, timeout=30) as r:
                txt = r.read().decode()
                return r.status, (txt if raw else (json.loads(txt) if txt else None))
        except urllib.error.HTTPError as e:
            txt = e.read().decode()
            try:
                return e.code, json.loads(txt)
            except ValueError:
                return e.code, txt


def mail_token(mail, to, kind):
    """Latest token of a kind (verify or invite) sent to an address."""
    for _ in range(20):
        try:
            with urllib.request.urlopen(f"{mail}/api/v1/search?query=to:{to}&limit=10", timeout=10) as r:
                msgs = json.load(r).get("messages", [])
            for m in msgs:
                with urllib.request.urlopen(f"{mail}/api/v1/message/{m['ID']}", timeout=10) as r:
                    text = json.load(r).get("Text", "")
                if kind == "invite" and "invit" not in text.lower():
                    continue
                if kind == "verify" and "invit" in text.lower():
                    continue
                t = re.search(r"token=([A-Za-z0-9_-]+)", text)
                if t:
                    return t.group(1)
        except OSError:
            pass
        time.sleep(1.5)
    return None


def user(app, mail, username):
    """Signed-in client for username (signs up and confirms the e-mail once)."""
    c = Client(app)
    email = f"{username}@acme.example"
    st, _ = c.call("POST", "/api/auth/login", {"login": username, "password": PASSWORD})
    if st != 200:
        st, body = c.call("POST", "/api/auth/signup", {"email": email, "username": username, "password": PASSWORD})
        if st not in (200, 201):
            raise SystemExit(f"signup {username}: {st} {body}")
        c.call("POST", "/api/auth/login", {"login": username, "password": PASSWORD})
    st, me = c.call("GET", "/api/me")
    if st == 200 and me.get("accounts") and me["accounts"][0].get("status") == "pending":
        tok = mail_token(mail, email, "verify")
        if tok:
            c.call("POST", "/api/auth/verify", {"token": tok})
    return c


def tenant_of(c, name_hint=None):
    st, me = c.call("GET", "/api/me")
    return me


def yaml_doc():
    out = []
    for name, (title, desc, only) in PROFILES_YAML.items():
        lines = [f"apiVersion: nochaos.io/v1", "kind: AccessProfile", "metadata:", f"  name: {name}", "spec:",
                 f"  name: {title}", f"  description: {json.dumps(desc)}", "  permissions:"]
        for k in sorted(FEATURES):
            lines.append(f"    {k}: {only.get(k, 'none')}")
        out.append("\n".join(lines))
    return "\n---\n".join(out) + "\n"


FEATURES = []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", default="http://localhost:18080")
    ap.add_argument("--mail", default="http://localhost:18025")
    a = ap.parse_args()
    owner = user(a.app, a.mail, OWNER)
    st, me = owner.call("GET", "/api/me")
    tenant = me["tenant"]["id"]
    print(f"organization: tenant {tenant}")
    st, prof = owner.call("GET", "/api/profiles")
    FEATURES.extend(prof["features"])
    # five profiles from YAML (configuration as code)
    st, res = owner.call("POST", "/api/config/apply", {"format": "yaml", "document": yaml_doc(), "prune": False})
    print(f"profiles from YAML: {st} {res.get('summary') if isinstance(res, dict) else res}")
    # the rest through the REST API (the Members page)
    st, prof = owner.call("GET", "/api/profiles")
    have = {p["name"]: p for p in prof["profiles"]}
    for name, (desc, only) in PROFILES_REST.items():
        perms = {k: only.get(k, "none") for k in FEATURES}
        if name in have:
            owner.call("PUT", f"/api/profiles/{have[name]['id']}", {"name": name, "description": desc, "permissions": perms})
        else:
            st, body = owner.call("POST", "/api/profiles", {"name": name, "description": desc, "permissions": perms})
            if st != 201:
                raise SystemExit(f"profile {name}: {st} {body}")
    st, prof = owner.call("GET", "/api/profiles")
    ids = {p["name"]: p["id"] for p in prof["profiles"]}
    print(f"profiles: {len(ids)} ({', '.join(sorted(ids))})")
    # invite, sign up, join, assign
    st, members = owner.call("GET", "/api/members")
    members = members["members"]
    member_ids = {m["username"]: m["user_id"] for m in members}
    for username, role, profile in PEOPLE:
        if username not in member_ids:
            email = f"{username}@acme.example"
            st, body = owner.call("POST", "/api/members/invitations", {"email": email, "role": role})
            if st not in (200, 201, 409):
                raise SystemExit(f"invite {username}: {st} {body}")
            c = user(a.app, a.mail, username)
            tok = mail_token(a.mail, email, "invite")
            st, body = c.call("POST", "/api/invitations/join", {"token": tok or ""})
            if st not in (200, 201, 204):
                raise SystemExit(f"join {username}: {st} {body}")
        st, members = owner.call("GET", "/api/members")
        members = members["members"]
        member_ids = {m["username"]: m["user_id"] for m in members}
        if profile:
            st, body = owner.call("PUT", f"/api/members/{member_ids[username]}/profile", {"profile_id": ids[profile]})
            if st != 204:
                raise SystemExit(f"assign {profile} to {username}: {st} {body}")
    st, members = owner.call("GET", "/api/members")
    members = members["members"]
    print(f"members: {len(members)}")
    for m in members:
        print(f"  {m['username']:<14} {m['role']:<7} {m.get('profile') or '(role only)'}")
    # checks, signed in as each persona, in the acme account
    fails = 0
    sessions = {}
    for username, method, path, body, expect in CHECKS:
        c = sessions.get(username)
        if c is None:
            c = Client(a.app)
            c.call("POST", "/api/auth/login", {"login": username, "password": PASSWORD})
            c.call("POST", "/api/account/switch", {"tenant": tenant})
            sessions[username] = c
        st, resp = c.call(method, path, body)
        denied = st == 403
        ok = denied if expect == "deny" else not denied
        fails += 0 if ok else 1
        msg = resp.get("error", "") if isinstance(resp, dict) else ""
        print(f"{'PASS' if ok else 'FAIL'} {username:<12} {method:<4} {path:<34} {st} expect {expect}{(': ' + msg[:70]) if msg and denied else ''}")
    print(f"{len(CHECKS) - fails}/{len(CHECKS)} checks passed")
    sys.exit(fails)


if __name__ == "__main__":
    main()
