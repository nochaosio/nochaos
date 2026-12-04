#!/usr/bin/env python3
"""Checks tools/catalog.yaml: every tool has what the catalog promises, ids
are unique, every image of a tool is pinned to the catalog's version across
the repository (dev/, infra/, deploy/, Dockerfiles), the files the two store
charts share are equal, and TOOLS.md is the table generated from it (run
with --write to regenerate it). Needs PyYAML."""
import os
import pathlib
import re
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
# A checkout of https://github.com/nochaosio/nochaos-helm-charts: next to this
# repository by default, NOCHAOS_CHARTS elsewhere.
CHARTS = pathlib.Path(os.environ.get("NOCHAOS_CHARTS", ROOT.parent.parent / "nochaos-helm-charts"))
PROFILES = {"single", "ha", "cloud"}
REQUIRED = ("id", "name", "role", "license", "homepage", "profiles", "used_by")


def table(tools):
    lines = ["| Tool | What it does for nochaos | License | Version | Profiles | Used by |", "|---|---|---|---|---|---|"]
    for t in tools:
        lines.append(f"| [{t['name']}]({t['homepage']}) | {t['role']} | {t['license']} | {t.get('version', '')} | "
                     f"{', '.join(t['profiles'])} | {', '.join(t['used_by'])} |")
    return "\n".join(lines) + "\n"


def version_ok(tag, version):
    """True when an image tag runs the catalog version: v1.154.0 and
    1.154.0-cluster run 1.154.0, 26.3.50.11-alpine runs 26.3, 8-alpine runs 8."""
    tag = tag.lstrip("v").split("-")[0]
    return tag == version or tag.startswith(version + ".")


def image_refs(path):
    """Every (repository, tag, line) a file pins: repo:tag strings (Compose,
    Dockerfile FROM, chart values) and {repository, tag} pairs of Helm values."""
    text = path.read_text()
    # Chart values name images under any key (images.metrics); elsewhere only
    # image: is one (REDIS_ADDR: redis:6379 is an address).
    key = r"[\w.-]+" if path.name == "values.yaml" else "image"
    for n, line in enumerate(text.splitlines(), 1):
        # The whole value of the key or a FROM line, never a host:port inside
        # a URL or a command.
        m = re.match(r"""\s*(?:-\s*)?(?:FROM\s+|""" + key + r""":\s*)["']?([a-z0-9.-]+(?:/[a-z0-9._-]+)*):([A-Za-z0-9][\w.-]*)["']?"""
                     r"(?:\s+AS\s+\S+)?\s*(?:#.*)?$", line)
        if m:
            yield m.group(1), m.group(2), n
    if path.name == "values.yaml":
        def walk(node):
            if isinstance(node, dict):
                if isinstance(node.get("repository"), str) and node.get("tag"):
                    yield node["repository"], str(node["tag"]), 0
                for v in node.values():
                    yield from walk(v)
            elif isinstance(node, list):
                for v in node:
                    yield from walk(v)
        for doc in yaml.safe_load_all(text):
            yield from walk(doc)


def pinned_versions(tools):
    """Each third-party tool runs one version everywhere: make dev (dev/), the
    tenant stack the managed service renders (infra/charts/tenant-stack), our
    images of third-party tools (infra/images, the Flink jobs image) and what
    people install (deploy/). The catalog's version is the one."""
    repo = ROOT.parent
    want = {img: t for t in tools for img in t.get("images") or []}
    files = [repo / "dev/compose.yaml", repo / "infra/charts/tenant-stack/values.yaml",
             repo / "apps/flink-jobs/Dockerfile", repo / "apps/flow/Dockerfile.kafka"]
    for pattern in ("dev/**/Dockerfile", "infra/images/*/Dockerfile", "deploy/compose/**/*.yaml",
                    "deploy/compose/**/Dockerfile"):
        files += sorted(repo.glob(pattern))
    # The Helm charts live in nochaosio/nochaos-helm-charts (CI checks it out).
    files += sorted(CHARTS.glob("charts/*/values.yaml"))
    errors, seen = [], set()
    for f in files:
        for image, tag, line in image_refs(f):
            t = want.get(image)
            if not t:
                continue
            seen.add(t["id"])
            if not version_ok(tag, str(t["version"])):
                where = f"{f.relative_to(repo)}:{line}" if line else str(f.relative_to(repo))
                errors.append(f"{where}: {image}:{tag}, the catalog says {t['id']} {t['version']}")
    for t in tools:
        if t.get("images") and t["id"] not in seen:
            errors.append(f"{t['id']}: none of its images is pinned anywhere; fix images in tools/catalog.yaml")
    return errors


# Files kept in two charts (one per installation path) that must stay the same.
SAME = [("infra/charts/tenant-stack/files/red-dashboard.json", "charts/nochaos-stores/files/red-dashboard.json")]


def same_files():
    repo = ROOT.parent
    if not (CHARTS / "charts").is_dir():
        return [f"no checkout of nochaos-helm-charts at {CHARTS}: clone it next to this repository or set NOCHAOS_CHARTS"]
    return [f"nochaos-helm-charts {b} differs from {a}: copy one over the other" for a, b in SAME
            if (repo / a).read_bytes() != (CHARTS / b).read_bytes()]


def main():
    tools = yaml.safe_load((ROOT / "tools/catalog.yaml").read_text())["tools"]
    errors, seen = [], set()
    for t in tools:
        tid = t.get("id", "?")
        for key in REQUIRED:
            if not t.get(key):
                errors.append(f"{tid}: {key} is missing")
        if not re.fullmatch(r"[a-z][a-z0-9]*(-[a-z0-9]+)*", str(tid)):
            errors.append(f"{tid}: id must be lowercase with dashes")
        if tid in seen:
            errors.append(f"{tid}: listed twice")
        seen.add(tid)
        for p in t.get("profiles") or []:
            if p not in PROFILES:
                errors.append(f"{tid}: unknown profile {p}")
    errors += pinned_versions(tools)
    errors += same_files()
    doc = ROOT / "TOOLS.md"
    head = ("# Tools\n\nThe open-source software nochaos is built on. nochaos is a layer above these\n"
            "tools. This table is generated from [tools/catalog.yaml](tools/catalog.yaml):\n"
            "edit the catalog and run `scripts/check.py --write`.\n\n")
    want = head + table(tools)
    if "--write" in sys.argv:
        doc.write_text(want)
    elif not doc.exists() or doc.read_text() != want:
        errors.append("TOOLS.md is out of date: run scripts/check.py --write")
    for e in errors:
        print("ERROR", e)
    print(f"{len(tools)} tools, {len(errors)} errors")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
