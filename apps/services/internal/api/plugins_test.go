package api

import (
	"net/http"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugin"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// A plugin route is a module route like any other: its flag is the plugin
// id, and the role it needs comes from the access its manifest declares.
func TestPluginRoutesAreModuleRoutes(t *testing.T) {
	m, ok := moduleFor("/api/internet-status")
	if !ok || m != features.Module("internet-status") {
		t.Fatalf("module: %q %v", m, ok)
	}
	if !features.Module("internet-status").Default() {
		t.Fatal("internet-status ships on (its manifest says flag.default: true)")
	}
	if got := requiredRole(http.MethodGet, "/api/internet-status"); got != store.RoleViewer {
		t.Fatalf("a read route needs a viewer, got %s", got)
	}
	// operators only
	if got := requiredRole(http.MethodGet, "/api/plugins"); got != store.RoleAdmin {
		t.Fatalf("/api/plugins: %s", got)
	}
}

// The built-in plugins run on a full installation and are refused, with the
// reason, on one that lacks what they require.
func TestPluginsStartOrAreUnavailable(t *testing.T) {
	full := &Server{}
	full.startPlugins()
	st := full.plugins.Statuses()
	if len(st) == 0 || st[0].Manifest.ID != "internet-status" || st[0].State != plugin.Running {
		t.Fatalf("full installation: %+v", st)
	}
	if len(full.pluginMounts) != 1 || len(full.pluginJobs) != 1 {
		t.Fatalf("mounts %d jobs %d", len(full.pluginMounts), len(full.pluginJobs))
	}
	offline := &Server{cfg: Config{Capabilities: []string{"metrics-store"}}}
	offline.startPlugins()
	st = offline.plugins.Statuses()
	if st[0].State != plugin.Unavailable || st[0].Reason == "" || len(offline.pluginMounts) != 0 || len(offline.pluginJobs) != 0 {
		t.Fatalf("without internet-egress: %+v, mounts %d", st[0], len(offline.pluginMounts))
	}
}

// Every built-in plugin's manifest is valid and its platform range includes
// this platform's version.
func TestBuiltinPluginsFitThisPlatform(t *testing.T) {
	for _, p := range builtinPlugins() {
		m := p.Manifest()
		if err := m.Validate(); err != nil {
			t.Errorf("%s: %v", m.ID, err)
		}
	}
	s := &Server{}
	s.startPlugins()
	for _, st := range s.plugins.Statuses() {
		if st.State != plugin.Running {
			t.Errorf("%s is %s on platform %s: %s", st.Manifest.ID, st.State, PlatformVersion, st.Reason)
		}
	}
}
