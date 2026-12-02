package api

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"sync"

	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/manifest"
	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugin"
	internetstatus "github.com/nochaosio/nochaos/apps/services/plugins/internet-status"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Plugins (docs/plugins.md). The platform is a backbone that hosts
// plugins written against the plugin SDK (pkg/sdk): a plugin declares its routes and jobs
// in a manifest, and this file is what makes them real.
//
// What a plugin gets for free, because its routes go through the same chain
// as every other route (requireSession):
//   - sign-in and keys;
//   - its feature flag, module.<plugin id> (off answers 404);
//   - the member's role and access profile, from the route's declared access.
//
// A plugin that cannot run in this installation (a missing capability, a
// version out of its range) is listed as unavailable and mounts nothing.

// PlatformVersion is the version plugins check their requires.nochaos
// against. The first release is 0.0.1 (docs/versioning.md).
const PlatformVersion = "0.0.1"

// DefaultCapabilities is what a full installation offers. A smaller one
// (single machine, no internet access) sets CAPABILITIES to what it has.
var DefaultCapabilities = []string{"metrics-store", "logs-store", "traces-store", "events-store", "object-store", "stream-aggregation", "internet-egress"}

// builtinPlugins are the plugins compiled into this binary. Adding a plugin
// is adding a line here (and its module to go.mod).
func builtinPlugins() []plugin.Plugin {
	return []plugin.Plugin{
		internetstatus.New(),
	}
}

// Every plugin is a module: its flag exists before any request is served.
func init() {
	for _, p := range builtinPlugins() {
		m := p.Manifest()
		features.Register(features.Module(m.ID), m.Flag.Default)
		for _, r := range m.API {
			pluginRoutes.add(m.ID, r)
		}
	}
}

// pluginRoutes knows the plugin and the access of every plugin route, for
// the module check (moduleFor) and the role check (requiredRole).
var pluginRoutes = &pluginRouteTable{}

type pluginRouteTable struct {
	mu     sync.RWMutex
	routes []pluginRouteInfo
}

type pluginRouteInfo struct {
	plugin string
	route  manifest.Route
	segs   []string
}

func (t *pluginRouteTable) add(pluginID string, r manifest.Route) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.routes = append(t.routes, pluginRouteInfo{plugin: pluginID, route: r, segs: strings.Split(r.Path, "/")})
}

// find is the declared route a request matches ({name} matches a segment).
// method "" matches any method.
func (t *pluginRouteTable) find(method, path string) (pluginRouteInfo, bool) {
	t.mu.RLock()
	defer t.mu.RUnlock()
	segs := strings.Split(path, "/")
	for _, r := range t.routes {
		if (method != "" && r.route.Method != method) || len(r.segs) != len(segs) {
			continue
		}
		ok := true
		for i, want := range r.segs {
			if !strings.HasPrefix(want, "{") && want != segs[i] {
				ok = false
				break
			}
		}
		if ok {
			return r, true
		}
	}
	return pluginRouteInfo{}, false
}

// pluginModule is the module (plugin id) that owns a path, if a plugin does.
func pluginModule(path string) (features.Module, bool) {
	r, ok := pluginRoutes.find("", path)
	return features.Module(r.plugin), ok
}

// pluginRole is the role a plugin route needs, from its declared access.
func pluginRole(method, path string) (string, bool) {
	r, ok := pluginRoutes.find(method, path)
	if !ok {
		return "", false
	}
	switch r.route.Access {
	case manifest.AccessAdmin:
		return store.RoleAdmin, true
	case manifest.AccessWrite:
		return store.RoleMember, true
	default:
		return store.RoleViewer, true
	}
}

// pluginPlatform is this server as the plugin SDK (pkg/sdk) sees it. Mount and Schedule
// only record: Handler mounts the routes on the mux it builds, RunBackground
// starts the jobs with its context.
type pluginPlatform struct{ s *Server }

func (p pluginPlatform) Version() manifest.Version {
	v, _ := manifest.ParseVersion(PlatformVersion)
	return v
}

func (p pluginPlatform) Capabilities() []string {
	if p.s.cfg.Capabilities != nil {
		return p.s.cfg.Capabilities
	}
	return DefaultCapabilities
}

func (p pluginPlatform) Logger() *slog.Logger {
	if p.s.log != nil {
		return p.s.log
	}
	return slog.Default()
}

func (p pluginPlatform) Mount(pluginID string, r manifest.Route, h plugin.Handler) {
	p.s.pluginMounts = append(p.s.pluginMounts, pluginMount{plugin: pluginID, route: r, h: h})
}

func (p pluginPlatform) Schedule(_ context.Context, pluginID string, j manifest.Job, fn plugin.JobFunc) {
	p.s.pluginJobs = append(p.s.pluginJobs, pluginJob{plugin: pluginID, job: j, fn: fn})
}

type pluginMount struct {
	plugin string
	route  manifest.Route
	h      plugin.Handler
}

type pluginJob struct {
	plugin string
	job    manifest.Job
	fn     plugin.JobFunc
}

// startPlugins registers and starts the built-in plugins, once per server.
func (s *Server) startPlugins() {
	s.pluginsOnce.Do(func() {
		s.plugins = plugin.NewRegistry()
		pf := pluginPlatform{s}
		for _, p := range builtinPlugins() {
			if err := s.plugins.Register(p); err != nil {
				pf.Logger().Error("plugin not registered", "error", err)
			}
		}
		s.plugins.Start(context.Background(), pf)
	})
}

// mountPlugins serves the routes of the running plugins.
func (s *Server) mountPlugins(rt routes) {
	s.startPlugins()
	for _, m := range s.pluginMounts {
		h := m.h
		rt.authed(m.route.Key(), func(w http.ResponseWriter, r *http.Request, sess Session) {
			h(w, r, plugin.Session{AccountID: sess.TenantID, UserID: sess.UserID, Role: sess.Role})
		})
	}
	rt.authed("GET /api/plugins", s.pluginsList)
}

// runPluginJobs starts the jobs of the running plugins: a pass right away,
// then one per interval. They run in every replica (a plugin's in-memory
// state is per process); a plugin that needs one pass per cluster takes a
// lock in its own storage.
func (s *Server) runPluginJobs(ctx context.Context) {
	s.startPlugins()
	for _, j := range s.pluginJobs {
		s.start(ctx, job{name: "plugin-" + j.plugin + "-" + j.job.Name, every: j.job.Interval(), run: j.fn, local: true})
	}
}

// pluginsList is every plugin of this installation and its state, for
// operators: which run, which cannot here and why.
func (s *Server) pluginsList(w http.ResponseWriter, _ *http.Request, _ Session) {
	s.startPlugins()
	writeJSON(w, http.StatusOK, map[string]any{
		"platform_version": PlatformVersion,
		"capabilities":     pluginPlatform{s}.Capabilities(),
		"plugins":          s.plugins.Statuses(),
	})
}
