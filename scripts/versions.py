#!/usr/bin/env python3
"""Versions of every part of nochaos (docs/versioning.md).

  scripts/versions.py                 # table of every part and its version
  scripts/versions.py json            # versions.json for a release (parts and tools)
  scripts/versions.py check [REF]     # fail when a part changed since REF (default: the
                                      # last v* tag) and its version did not, or when
                                      # deploy/ names more than one app version
  scripts/versions.py app             # the version deploy/ installs (charts' appVersion,
                                      # Compose default)
  scripts/versions.py app X.Y.Z       # set it everywhere in deploy/ and raise the patch
                                      # version of every chart whose appVersion changed
"""
import json
import pathlib
import re
import subprocess
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent


def git(*args, check=True):
    r = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True)
    if check and r.returncode != 0:
        raise SystemExit(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r


def read(path, ref=None):
    """A file of the working tree, or of a commit."""
    if ref is None:
        p = ROOT / path
        return p.read_text() if p.exists() else None
    r = git("show", f"{ref}:{path}", check=False)
    return r.stdout if r.returncode == 0 else None


def parts(ref=None):
    """[(kind, name, version, paths)] at ref (None: the working tree)."""
    out = []
    if ref is None:
        manifests = sorted(str(p.relative_to(ROOT)) for p in (ROOT / "apps/services/plugins").glob("*/plugin.yaml"))
    else:
        manifests = sorted(f for f in git("ls-tree", "-r", "--name-only", ref, "apps/services/plugins").stdout.split()
                           if f.endswith("/plugin.yaml"))
    for m in manifests:
        doc = yaml.safe_load(read(m, ref) or "{}") or {}
        out.append(("plugin", doc.get("id", m.split("/")[-2]), str(doc.get("version", "")), [str(pathlib.PurePath(m).parent)]))
    jobs = yaml.safe_load(read("apps/flink-jobs/jobs.yaml", ref) or "{}") or {}
    for j in jobs.get("jobs", []):
        out.append(("flink-job", j["name"], str(j["version"]), [f"apps/flink-jobs/src/main/java/io/nochaos/oop/stream/{j['package']}"]))
    sdk = (read("apps/services/pkg/sdk/VERSION", ref) or "").strip()
    if sdk:
        out.append(("sdk", "plugin-sdk", sdk, ["apps/services/pkg/sdk"]))
    ext = re.search(r'APIVersion\s*=\s*"([^"]+)"', read("apps/services/pkg/extension/extension.go", ref) or "")
    if ext:
        out.append(("sdk", "extension-api", ext.group(1), ["apps/services/pkg/extension"]))
    pkg = read("apps/sdk-browser/package.json", ref)
    if pkg:
        out.append(("sdk", "browser-sdk", json.loads(pkg)["version"], ["apps/sdk-browser/src"]))
    return out


def tools():
    """Third-party images make dev runs, by name: the versions the release was tested with."""
    out = {}
    compose = yaml.safe_load((ROOT / "dev/compose.yaml").read_text())
    for svc in (compose.get("services") or {}).values():
        img = svc.get("image", "")
        if img and not img.startswith(("oop/", "nochaos")) and ":" in img and "${" not in img:
            name, tag = img.rsplit(":", 1)
            out[name] = tag
    stack = yaml.safe_load((ROOT / "infra/charts/tenant-stack/values.yaml").read_text()) or {}
    for img in (stack.get("images") or {}).values():
        if ":" in img and not img.startswith("oop/"):
            name, tag = img.rsplit(":", 1)
            out[name] = tag
    flink = re.search(r"^FROM (flink:\S+)", (ROOT / "apps/flink-jobs/Dockerfile").read_text(), re.M)
    if flink:
        out["flink"] = flink.group(1).split(":", 1)[1]
    return dict(sorted(out.items()))


# Where deploy/ names the version of the nochaos images it installs.
APP_VERSION = [
    ("deploy/helm/*/Chart.yaml", r'^(appVersion: ")([^"]+)(")'),
    ("deploy/compose/.env.example", r"^(NOCHAOS_VERSION=)(\S+)()"),
    ("deploy/compose/**/*compose*.yaml", r"(NOCHAOS_VERSION:-)([^}]+)(\})"),
    ("deploy/compose/*.sh", r"(NOCHAOS_VERSION:-)([^}]+)(\})"),
]


def app_versions():
    """{version: [files]} of every place in deploy/ that names the app version."""
    found = {}
    for pattern, rx in APP_VERSION:
        for f in sorted(ROOT.glob(pattern)):
            for m in re.finditer(rx, f.read_text(), re.M):
                found.setdefault(m.group(2), set()).add(str(f.relative_to(ROOT)))
    return {v: sorted(fs) for v, fs in found.items()}


def app_version():
    found = app_versions()
    if len(found) != 1:
        detail = "\n  ".join(f"{v}: {', '.join(fs)}" for v, fs in sorted(found.items()))
        sys.exit(f"deploy/ names {len(found)} app versions (scripts/versions.py app X.Y.Z sets one):\n  {detail}")
    return next(iter(found))


def set_app_version(new):
    if not re.fullmatch(r"\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?", new):
        sys.exit(f"not a version: {new}")
    bumped = {}
    for pattern, rx in APP_VERSION:
        for f in sorted(ROOT.glob(pattern)):
            old = f.read_text()
            text = re.sub(rx, lambda m: m.group(1) + new + m.group(3), old, flags=re.M)
            if f.name == "Chart.yaml" and text != old:
                # A chart whose content changes needs a new version (ct lint).
                def bump(m):
                    major, minor, patch = m.group(2).split(".")
                    v = f"{major}.{minor}.{int(patch) + 1}"
                    bumped[f.parent.name] = v
                    return m.group(1) + v
                text = re.sub(r"^(version: )(\d+\.\d+\.\d+)$", bump, text, count=1, flags=re.M)
            if text != old:
                f.write_text(text)
                print(f"  {f.relative_to(ROOT)}")
    # The umbrella chart depends on the exact versions of the others.
    umbrella = ROOT / "deploy/helm/nochaos/Chart.yaml"
    text = umbrella.read_text()
    for name, v in bumped.items():
        text = re.sub(rf"(- name: {re.escape(name)}\n\s+version: )\S+", rf"\g<1>{v}", text)
    umbrella.write_text(text)
    for name, v in sorted(bumped.items()):
        print(f"  chart {name} {v}")


def last_tag():
    r = git("describe", "--tags", "--abbrev=0", "--match", "v*", check=False)
    return r.stdout.strip() if r.returncode == 0 else None


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    now = parts()
    if cmd == "list":
        w = max(len(n) for _, n, _, _ in now)
        for kind, name, ver, _ in now:
            print(f"{kind:10} {name:{w}}  {ver}")
    elif cmd == "json":
        print(json.dumps({"parts": {f"{k}/{n}": v for k, n, v, _ in now}, "tools": tools()}, indent=2))
    elif cmd == "app":
        if len(sys.argv) > 2:
            set_app_version(sys.argv[2])
        print(app_version())
    elif cmd == "check":
        app_version()
        ref = sys.argv[2] if len(sys.argv) > 2 else last_tag()
        if not ref:
            print("no release tag yet: nothing to compare")
            return
        before = {(k, n): v for k, n, v, _ in parts(ref)}
        bad = []
        for kind, name, ver, paths in now:
            changed = git("diff", "--quiet", ref, "--", *paths, check=False).returncode != 0
            if changed and (kind, name) in before and before[(kind, name)] == ver:
                bad.append(f"{kind} {name}: changed since {ref} but still {ver} ({', '.join(paths)})")
        if bad:
            print("raise the version (and the changelog) of:\n  " + "\n  ".join(bad))
            sys.exit(1)
        print(f"every changed part has a new version since {ref}")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
