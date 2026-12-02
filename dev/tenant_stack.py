#!/usr/bin/env python3
"""Turns the rendered tenant-stack chart into a Docker Compose file.

make dev runs one shared tenant sub-stack instead of a t-<id> namespace per
account. To keep it identical to production, nothing about the tenant
components is written by hand: images, args, literal env, config files,
init containers and postStart hooks all come from `helm template
infra/charts/tenant-stack`. Only the components asked for are emitted, each
under a Compose profile with its own name.

Usage: tenant_stack.py --render rendered.yaml --components metrics,traces --out .dev/tenant \
         [--build oop/grafana:dev=../../infra/images/grafana ...]
"""
import argparse
import os
import sys

import yaml

WORKLOADS = ("Deployment", "StatefulSet")


def load(text):
    return [d for d in yaml.safe_load_all(text) if d]


def workloads(docs):
    return {d["metadata"]["name"]: d for d in docs if d["kind"] in WORKLOADS}


def config_maps(docs):
    return {d["metadata"]["name"]: d.get("data") or {} for d in docs if d["kind"] == "ConfigMap"}


def _env(container):
    # Only literal values: valueFrom (resource fields, secrets) has no Compose
    # equivalent and none of it is needed outside Kubernetes.
    return {e["name"]: str(e["value"]) for e in container.get("env", []) if "value" in e}


def _mounts(name, container, volumes, cms, files_dir, rel_dir, out_volumes, written):
    """Compose volume entries for a container's volumeMounts."""
    result = []
    for m in container.get("volumeMounts", []):
        vol = volumes.get(m["name"], {})
        target = m["mountPath"]
        if "configMap" in vol:
            cm = vol["configMap"]["name"]
            data = cms.get(cm)
            if data is None:
                raise ValueError(f"{name}: ConfigMap {cm} not rendered")
            cm_dir = os.path.join(files_dir, cm)
            for key, value in data.items():
                path = os.path.join(cm_dir, key)
                if path not in written:
                    os.makedirs(cm_dir, exist_ok=True)
                    with open(path, "w") as f:
                        f.write(value)
                    written.add(path)
            if m.get("subPath"):
                if m["subPath"] not in data:
                    raise ValueError(f"{name}: key {m['subPath']} missing in ConfigMap {cm}")
                source = os.path.join(rel_dir, cm, m["subPath"])
            else:
                source = os.path.join(rel_dir, cm)
            result.append({"type": "bind", "source": source, "target": target, "read_only": True})
        elif "emptyDir" in vol:
            result.append({"type": "tmpfs", "target": target})
        else:
            # PersistentVolumeClaim (volumeClaimTemplates) or anything else: a named volume.
            vname = f"{name}-{m['name']}"
            out_volumes[vname] = {}
            result.append({"type": "volume", "source": vname, "target": target})
    return result


def _service(workload_name, container, builds):
    svc = {"image": container["image"], "profiles": [workload_name]}
    if container["image"] in builds:
        # In-house image: built from this repo, never pulled.
        svc["build"] = {"context": builds[container["image"]]}
        svc["pull_policy"] = "build"
    if container.get("command"):
        svc["entrypoint"] = container["command"]
    if container.get("args"):
        svc["command"] = container["args"]
    env = _env(container)
    if env:
        svc["environment"] = env
    return svc


def compose(docs, components, files_dir, rel_dir="./files", builds=None, written=None):
    """Returns the Compose document for the selected components. builds maps
    in-house images to their build context (relative to the Compose file).
    Paths of the config files it writes are added to `written`."""
    builds = builds or {}
    wl = workloads(docs)
    cms = config_maps(docs)
    unknown = [c for c in components if c not in wl]
    if unknown:
        raise ValueError(f"components not in the chart: {', '.join(unknown)} (have {', '.join(sorted(wl))})")
    services, volumes = {}, {}
    written = set() if written is None else written
    for name in components:
        spec = wl[name]["spec"]["template"]["spec"]
        vols = {v["name"]: v for v in spec.get("volumes", [])}
        main = spec["containers"][0]
        svc = _service(name, main, builds)
        mounts = _mounts(name, main, vols, cms, files_dir, rel_dir, volumes, written)
        if mounts:
            svc["volumes"] = mounts
        hook = (main.get("lifecycle") or {}).get("postStart", {}).get("exec")
        if hook:
            svc["post_start"] = [{"command": hook["command"]}]
        # No Compose healthcheck: several images have no shell. Readiness is
        # the API's own probe (/api/health), the same one that activates tenants.
        deps = {}
        for init in spec.get("initContainers", []):
            iname = f"{name}-{init['name']}"
            isvc = _service(name, init, builds)
            # The main container builds the image; the init container reuses it.
            isvc.pop("build", None)
            if "pull_policy" in isvc:
                isvc["pull_policy"] = "never"
            imounts = _mounts(name, init, vols, cms, files_dir, rel_dir, volumes, written)
            if imounts:
                isvc["volumes"] = imounts
            isvc["restart"] = "no"
            services[iname] = isvc
            deps[iname] = {"condition": "service_completed_successfully"}
        if deps:
            svc["depends_on"] = deps
        svc["restart"] = "unless-stopped"
        services[name] = svc
    doc = {"services": services}
    if volumes:
        doc["volumes"] = volumes
    return doc


def prune(files_dir, keep):
    """Deletes config files (and emptied directories) not written by this run.

    The files are rewritten in place instead of deleting the directory first:
    running containers bind-mount these paths, and a mount keeps pointing at
    the old inode, so a deleted-and-recreated directory looks empty inside a
    container that was not recreated (Grafana lost its dashboards that way)."""
    keep = {os.path.abspath(k) for k in keep}
    for dirpath, _dirs, files in os.walk(files_dir, topdown=False):
        for name in files:
            path = os.path.abspath(os.path.join(dirpath, name))
            if path not in keep:
                os.remove(path)
        if dirpath != files_dir and not os.listdir(dirpath):
            os.rmdir(dirpath)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--render", required=True, help="output of helm template for the tenant-stack chart")
    p.add_argument("--components", required=True, help="comma-separated workload names (metrics,traces,...)")
    p.add_argument("--out", required=True, help="directory for compose.yaml and the config files")
    p.add_argument("--build", action="append", default=[], metavar="IMAGE=CONTEXT",
                   help="build this image from CONTEXT (relative to --out) instead of pulling it")
    a = p.parse_args(argv)
    builds = {}
    for b in a.build:
        image, sep, context = b.partition("=")
        if not sep or not image or not context:
            raise ValueError(f"--build needs IMAGE=CONTEXT, got {b!r}")
        builds[image] = context
    components = [c for c in (x.strip() for x in a.components.split(",")) if c]
    with open(a.render) as f:
        docs = load(f.read())
    files_dir = os.path.join(a.out, "files")
    os.makedirs(files_dir, exist_ok=True)
    written = set()
    doc = compose(docs, components, files_dir, builds=builds, written=written)
    prune(files_dir, written)
    with open(os.path.join(a.out, "compose.yaml"), "w") as f:
        f.write("# Generated by dev/tenant_stack.py from infra/charts/tenant-stack. Do not edit.\n")
        yaml.safe_dump(doc, f, sort_keys=False)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValueError as e:
        print(f"tenant_stack: {e}", file=sys.stderr)
        sys.exit(1)
