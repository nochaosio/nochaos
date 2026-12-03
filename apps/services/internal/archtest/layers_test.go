// Package archtest guards the dependency layers of the Go services
// (docs/architecture.md#go-layers). A package may import packages of its own layer or
// below; a service package never imports another service package. New
// packages must be added to a layer here, so every dependency is a decision.
package archtest

import (
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

const module = "github.com/nochaosio/nochaos/apps/services/internal/"

var layers = map[string]int{
	// 0: foundation, no internal imports besides this layer.
	"env": 0, "ids": 0, "keys": 0, "metrics": 0, "password": 0, "tokens": 0,
	"backends": 0, "privacy": 0, "features": 0, "redq": 0, "oql": 0, "anomaly": 0, "rum": 0, "ttlcache": 0, "mail": 0,
	"audit": 0, "totp": 0, "envs": 0, "loadgen": 0,
	// test support (imported by tests only): stand-ins for another edition's extension points.
	"testedition": 0,
	// 1: process runtime (logging, HTTP server, tracing, JSON responses).
	"run": 1, "httpkit": 1,
	// 2: data access (PostgreSQL, Redis mirror).
	"db": 2, "store": 2, "state": 2, "objstore": 2, "rumstore": 2, "notify": 2,
	// 3: domain logic shared by services.
	"alerts": 3, "probes": 3, "llm": 3, "dataexport": 3,
	// 4: services, one per binary under cmd/.
	"api": 4, "authz": 4, "router": 4, "collector": 4, "mcp": 4,
	// test-only package
	"archtest": 5,
}

const serviceLayer = 4

func imports(t *testing.T, dir string) []string {
	t.Helper()
	files, _ := filepath.Glob(filepath.Join(dir, "*.go"))
	seen := map[string]bool{}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue // tests may wire anything together
		}
		af, err := parser.ParseFile(token.NewFileSet(), f, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, im := range af.Imports {
			p := strings.Trim(im.Path.Value, `"`)
			if strings.HasPrefix(p, module) {
				seen[strings.SplitN(strings.TrimPrefix(p, module), "/", 2)[0]] = true
			}
		}
	}
	out := make([]string, 0, len(seen))
	for p := range seen {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

func TestLayers(t *testing.T) {
	entries, err := os.ReadDir("..")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		pkg := e.Name()
		layer, ok := layers[pkg]
		if !ok {
			t.Errorf("package internal/%s has no layer: add it to archtest (and docs/ARCHITECTURE.md)", pkg)
			continue
		}
		for _, dep := range imports(t, filepath.Join("..", pkg)) {
			dl, ok := layers[dep]
			switch {
			case !ok:
				t.Errorf("%s imports unknown package %s", pkg, dep)
			case dl > layer:
				t.Errorf("%s (layer %d) must not import %s (layer %d)", pkg, layer, dep, dl)
			case dl == serviceLayer && layer == serviceLayer && dep != pkg:
				t.Errorf("service %s must not import service %s: move the shared code down a layer", pkg, dep)
			}
		}
	}
}
