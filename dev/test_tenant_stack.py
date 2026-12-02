import os
import tempfile
import unittest

import tenant_stack as ts

RENDER = """
apiVersion: v1
kind: ConfigMap
metadata: {name: events-config}
data:
  oop-users.xml: <clickhouse/>
  schema.sql: CREATE DATABASE oop;
---
apiVersion: v1
kind: ConfigMap
metadata: {name: grafana-dashboards}
data:
  red.json: '{}'
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: metrics}
spec:
  template:
    spec:
      containers:
        - name: metrics
          image: vm:1
          args: [-storageDataPath=/data, -retentionPeriod=3d]
          readinessProbe: {httpGet: {path: /health, port: 8428}}
          volumeMounts: [{name: data, mountPath: /data}]
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: events}
spec:
  template:
    spec:
      containers:
        - name: clickhouse
          image: ch:1
          env:
            - {name: CLICKHOUSE_DO_NOT_CHOWN, value: "1"}
            - {name: GOMEMLIMIT, valueFrom: {resourceFieldRef: {resource: limits.memory}}}
          lifecycle: {postStart: {exec: {command: [sh, -c, "clickhouse-client < /schema.sql"]}}}
          volumeMounts:
            - {name: data, mountPath: /var/lib/clickhouse}
            - {name: config, mountPath: /etc/users.xml, subPath: oop-users.xml}
            - {name: logs, mountPath: /var/log/clickhouse-server}
      volumes:
        - {name: config, configMap: {name: events-config}}
        - {name: logs, emptyDir: {}}
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: grafana}
spec:
  template:
    spec:
      initContainers:
        - name: seed-db
          image: grafana:1
          command: [/bin/sh, -c, cp seed db]
          volumeMounts: [{name: data, mountPath: /var/lib/grafana}]
      containers:
        - name: grafana
          image: grafana:1
          env: [{name: GF_SERVER_ROOT_URL, value: "http://localhost:18080/grafana/"}]
          volumeMounts:
            - {name: dashboards, mountPath: /var/lib/grafana/dashboards}
            - {name: data, mountPath: /var/lib/grafana}
      volumes:
        - {name: dashboards, configMap: {name: grafana-dashboards}}
"""


class TenantStackTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.docs = ts.load(RENDER)

    def build(self, components):
        return ts.compose(self.docs, components, self.tmp.name)

    def test_only_selected_components(self):
        doc = self.build(["metrics"])
        self.assertEqual(list(doc["services"]), ["metrics"])
        m = doc["services"]["metrics"]
        self.assertEqual(m["image"], "vm:1")
        self.assertEqual(m["command"], ["-storageDataPath=/data", "-retentionPeriod=3d"])
        self.assertEqual(m["profiles"], ["metrics"])
        self.assertEqual(m["volumes"], [{"type": "volume", "source": "metrics-data", "target": "/data"}])
        self.assertIn("metrics-data", doc["volumes"])
        self.assertNotIn("healthcheck", m)

    def test_config_files_hooks_and_literal_env(self):
        e = self.build(["events"])["services"]["events"]
        self.assertEqual(e["environment"], {"CLICKHOUSE_DO_NOT_CHOWN": "1"})
        self.assertEqual(e["post_start"], [{"command": ["sh", "-c", "clickhouse-client < /schema.sql"]}])
        bind = [v for v in e["volumes"] if v["type"] == "bind"][0]
        self.assertEqual(bind, {"type": "bind", "source": "./files/events-config/oop-users.xml", "target": "/etc/users.xml", "read_only": True})
        with open(os.path.join(self.tmp.name, "events-config", "oop-users.xml")) as f:
            self.assertEqual(f.read(), "<clickhouse/>")
        self.assertIn({"type": "tmpfs", "target": "/var/log/clickhouse-server"}, e["volumes"])

    def test_rerender_keeps_inodes_and_prunes_stale_files(self):
        # Running containers bind-mount these paths: a re-render must rewrite
        # files in place (same inode) and only delete what is no longer used.
        written = set()
        ts.compose(self.docs, ["events"], self.tmp.name, written=written)
        path = os.path.join(self.tmp.name, "events-config", "oop-users.xml")
        inode = os.stat(path).st_ino
        stale_dir = os.path.join(self.tmp.name, "gone")
        os.makedirs(stale_dir)
        with open(os.path.join(stale_dir, "old.yaml"), "w") as f:
            f.write("x")
        written = set()
        ts.compose(self.docs, ["events"], self.tmp.name, written=written)
        ts.prune(self.tmp.name, written)
        self.assertEqual(os.stat(path).st_ino, inode)
        self.assertFalse(os.path.exists(stale_dir))
        self.assertIn(os.path.abspath(path), {os.path.abspath(w) for w in written})

    def test_init_containers_run_first_and_share_volumes(self):
        doc = self.build(["grafana"])
        init = doc["services"]["grafana-seed-db"]
        g = doc["services"]["grafana"]
        self.assertEqual(init["entrypoint"], ["/bin/sh", "-c", "cp seed db"])
        self.assertEqual(init["restart"], "no")
        self.assertEqual(g["depends_on"], {"grafana-seed-db": {"condition": "service_completed_successfully"}})
        self.assertIn({"type": "volume", "source": "grafana-data", "target": "/var/lib/grafana"}, init["volumes"])
        self.assertIn({"type": "volume", "source": "grafana-data", "target": "/var/lib/grafana"}, g["volumes"])
        self.assertIn({"type": "bind", "source": "./files/grafana-dashboards", "target": "/var/lib/grafana/dashboards", "read_only": True}, g["volumes"])
        self.assertEqual(init["profiles"], ["grafana"])

    def test_in_house_images_are_built_once(self):
        doc = ts.compose(self.docs, ["grafana", "metrics"], self.tmp.name, builds={"grafana:1": "../../infra/images/grafana"})
        g, init, m = doc["services"]["grafana"], doc["services"]["grafana-seed-db"], doc["services"]["metrics"]
        self.assertEqual(g["build"], {"context": "../../infra/images/grafana"})
        self.assertEqual(g["pull_policy"], "build")
        self.assertNotIn("build", init)
        self.assertEqual(init["pull_policy"], "never")
        self.assertNotIn("build", m)

    def test_unknown_component_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "jaeger"):
            self.build(["metrics", "jaeger"])

    def test_missing_config_key_is_an_error(self):
        docs = ts.load(RENDER.replace("subPath: oop-users.xml", "subPath: nope.xml"))
        with self.assertRaisesRegex(ValueError, "nope.xml"):
            ts.compose(docs, ["events"], self.tmp.name)

    def test_real_chart_renders_every_component(self):
        """With helm available (scripts/dev.sh renders it), the real chart must convert."""
        path = os.environ.get("TENANT_RENDER")
        if not path:
            self.skipTest("TENANT_RENDER not set")
        with open(path) as f:
            docs = ts.load(f.read())
        doc = ts.compose(docs, ["metrics", "traces", "logs", "events", "grafana", "jaeger"], self.tmp.name)
        self.assertTrue({"metrics", "traces", "logs", "events", "grafana", "jaeger"} <= set(doc["services"]))


if __name__ == "__main__":
    unittest.main()
