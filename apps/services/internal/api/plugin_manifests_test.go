package api

import (
	"bytes"
	"flag"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/manifest"
	"go.yaml.in/yaml/v3"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/mcp"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Every module that still lives in this repository has a manifest in
// plugins/<id>/plugin.yaml, the first step of its move to a plugin
// (docs/plugins.md). The manifests are not decoration: this test
// derives from the code what each module really serves and owns, and fails
// when a manifest says anything else.
//
//	go test ./internal/api -run PluginManifests -update-plugins
//
// rewrites the derived fields (api, flag, configKinds, mcpTools) and leaves
// the written ones (name, summary, ui, tools, requires) alone.
var updatePlugins = flag.Bool("update-plugins", false, "rewrite the derived fields of plugins/*/plugin.yaml")

const pluginsDir = "../../plugins"

// derived is what the code says a module owns.
type derived struct {
	routes      []manifest.Route
	flagDefault bool
	configKinds []string
	mcpTools    []string
}

func deriveModules(t *testing.T) map[string]*derived {
	t.Helper()
	out := map[string]*derived{}
	get := func(m features.Module) *derived {
		if out[string(m)] == nil {
			out[string(m)] = &derived{flagDefault: m.Default()}
		}
		return out[string(m)]
	}
	for _, m := range features.All {
		get(m)
	}
	// routes: every authed route of a module, with the access its role means
	param := regexp.MustCompile(`\{[^}]+\}`)
	s := New(Config{}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.routeSeen = func(pattern string, _, _ any) {
		method, path, ok := strings.Cut(pattern, " ")
		if !ok || !strings.HasPrefix(path, "/api/") {
			return // embedded UIs (/grafana/, /jaeger/, /flow-lab/) are proxies, not API routes
		}
		example := param.ReplaceAllString(path, "x")
		mod, ok := moduleFor(example)
		if !ok {
			return // core
		}
		access := map[string]string{store.RoleViewer: manifest.AccessRead, store.RoleMember: manifest.AccessWrite,
			store.RoleAdmin: manifest.AccessAdmin, store.RoleOwner: manifest.AccessAdmin}[requiredRole(method, example)]
		if method == "GET" && access == manifest.AccessWrite {
			access = manifest.AccessRead // a member-only read is still a read; the role check stays in the platform
		}
		d := get(mod)
		d.routes = append(d.routes, manifest.Route{Method: method, Path: path, Access: access})
	}
	_ = s.Handler()
	for _, k := range configKinds {
		if k.Module != "" {
			d := get(k.Module)
			d.configKinds = append(d.configKinds, k.Kind)
		}
	}
	for _, tool := range mcp.Tools() {
		if tool.Module != "" {
			d := get(features.Module(tool.Module))
			d.mcpTools = append(d.mcpTools, tool.Name)
		}
	}
	for _, d := range out {
		sort.Slice(d.routes, func(i, j int) bool { return d.routes[i].Key() < d.routes[j].Key() })
		sort.Strings(d.configKinds)
		sort.Strings(d.mcpTools)
	}
	return out
}

func TestPluginManifestsMatchTheCode(t *testing.T) {
	builtin := map[string]bool{}
	for _, p := range builtinPlugins() {
		builtin[p.Manifest().ID] = true // already real plugins, with their own repository and tests
	}
	want := deriveModules(t)
	var ids []string
	for id := range want {
		if !builtin[id] {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	alertKinds := map[string]string{}
	for _, id := range ids {
		path := filepath.Join(pluginsDir, id, "plugin.yaml")
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Errorf("module %s has no manifest (%s): every module needs one", id, path)
			continue
		}
		var m manifest.Manifest
		dec := yaml.NewDecoder(bytes.NewReader(raw))
		dec.KnownFields(true)
		if err := dec.Decode(&m); err != nil {
			t.Errorf("%s: %v", path, err)
			continue
		}
		d := want[id]
		fixed := m
		fixed.API, fixed.Flag.Default, fixed.ConfigKinds, fixed.MCPTools = d.routes, d.flagDefault, d.configKinds, d.mcpTools
		if *updatePlugins {
			out, err := yaml.Marshal(fixed)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, out, 0o600); err != nil {
				t.Fatal(err)
			}
			m = fixed
		}
		if m.ID != id {
			t.Errorf("%s: id is %q, the folder says %q", path, m.ID, id)
		}
		if err := m.Validate(); err != nil {
			t.Errorf("%s: %v", path, err)
		}
		if !slices.Equal(m.RouteKeys(), fixed.RouteKeys()) || !slices.EqualFunc(m.API, fixed.API, func(a, b manifest.Route) bool { return a == b }) {
			t.Errorf("%s: api does not match the routes of the code (run with -update-plugins)", path)
		}
		if m.Flag.Default != d.flagDefault {
			t.Errorf("%s: flag.default is %v, the code says %v", path, m.Flag.Default, d.flagDefault)
		}
		if !slices.Equal(m.ConfigKinds, d.configKinds) || !slices.Equal(m.MCPTools, d.mcpTools) {
			t.Errorf("%s: configKinds or mcpTools do not match the code (run with -update-plugins)", path)
		}
		for _, dep := range m.Requires.Plugins {
			if want[dep] == nil {
				t.Errorf("%s: requires the plugin %q, which does not exist", path, dep)
			}
		}
		for _, k := range m.AlertKinds {
			if other, dup := alertKinds[k]; dup {
				t.Errorf("alert kind %q is claimed by %s and %s", k, other, id)
			}
			alertKinds[k] = id
		}
	}
	// every alert kind the alerter knows belongs to exactly one module
	for _, k := range alerts.Kinds {
		if alertKinds[string(k)] == "" {
			t.Errorf("alert kind %q belongs to no manifest (alertKinds)", k)
		}
	}
	// no manifest without a module
	dirs, _ := os.ReadDir(pluginsDir)
	for _, dir := range dirs {
		if dir.IsDir() && want[dir.Name()] == nil {
			t.Errorf("plugins/%s has a manifest but there is no such module", dir.Name())
		}
	}
}

// The menu a manifest declares is the menu the portal shows for that module
// (apps/portal/src/lib/features.js, MODULE_PATHS).
func TestPluginManifestsMatchTheMenu(t *testing.T) {
	js, err := os.ReadFile("../../../portal/src/lib/features.js")
	if err != nil {
		t.Skip("portal sources not present")
	}
	block := regexp.MustCompile(`(?s)MODULE_PATHS = \{(.*?)\n\};`).FindSubmatch(js)
	if block == nil {
		t.Fatal("MODULE_PATHS not found in features.js")
	}
	portal := map[string][]string{}
	for _, m := range regexp.MustCompile(`(?m)^\s*([a-z]+): \[([^\]]*)\]`).FindAllSubmatch(block[1], -1) {
		for _, p := range regexp.MustCompile(`'([^']+)'`).FindAllSubmatch(m[2], -1) {
			portal[string(m[1])] = append(portal[string(m[1])], string(p[1]))
		}
	}
	dirs, _ := os.ReadDir(pluginsDir)
	for _, dir := range dirs {
		m, err := manifest.Load(filepath.Join(pluginsDir, dir.Name(), "plugin.yaml"))
		if err != nil {
			continue // reported by TestPluginManifestsMatchTheCode
		}
		for _, n := range m.UI.Nav {
			owned := slices.ContainsFunc(portal[m.ID], func(prefix string) bool { return n.Path == prefix || strings.HasPrefix(n.Path, prefix+"/") })
			if !owned {
				t.Errorf("%s: menu item %s is not a path of this module in the portal (MODULE_PATHS has %v)", m.ID, n.Path, portal[m.ID])
			}
		}
	}
}
