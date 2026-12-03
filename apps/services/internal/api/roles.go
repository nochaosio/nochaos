package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Permissions (docs/decisions.md D27). Reading is open to every member; writing
// needs admin unless listed here. A shared read-only session is a viewer.
var (
	// Calls that change nothing (or only the caller's own session).
	viewerWrites = map[string]bool{
		"/api/auth/logout":                     true,
		"/api/account/switch":                  true,
		"/api/events/sql":                      true, // read-only ClickHouse user
		"/api/alerts/preview":                  true, // evaluates without saving
		"/api/privacy/test":                    true, // masks a sample, saves nothing
		"/api/invitations/join":                true, // joins another account with an invitation
		"/api/members/me":                      true, // leaves the account (the owner cannot)
		"/api/slos/preview":                    true, // evaluates without saving
		"/api/query/oql":                       true, // dashboards: runs a read-only logs/events query
		"/api/auth/verify/resend":              true, // mails the caller's own address
		"/api/funnels":                         true, // runs a read-only funnel query
		"/api/dashboard-tools/variable-values": true, // reads the values a variable offers
		// The caller's own second factor (auth_mfa.go): password and code checked there.
		"/api/auth/mfa/enrol":          true,
		"/api/auth/mfa/confirm":        true,
		"/api/auth/mfa/recovery-codes": true,
		"/api/auth/mfa/disable":        true,
	}
	// Day-to-day work of an engineer.
	memberPrefixes = []string{"/api/alerts", "/api/slos", "/api/dashboards", "/api/schema", "/api/sessions", "/api/probes", "/api/probe-modules",
		"/api/dashboard-tools", "/api/incidents", "/api/catalog", "/api/notebooks",
		"/api/config"} // config as code: plan and apply (notification channels re-checked as admin)
	// Only the owner can end the account.
	// (Extensions declare their own roles for their routes.)
	ownerPaths = map[string]bool{"/api/account/security": true} // requiring a second factor from every member
)

// requiredRole is the minimum role for r: what an extension declared for
// its route, otherwise the platform's rules.
func (s *Server) requiredRole(r *http.Request) string {
	if role, ok := s.extRole(r); ok {
		return role
	}
	return requiredRole(r.Method, r.URL.Path)
}

// requiredRole returns the minimum role for a request.
func requiredRole(method, path string) string {
	// A plugin route needs what its manifest declares (plugins.go).
	if role, ok := pluginRole(method, path); ok {
		return role
	}
	if method == http.MethodGet || method == http.MethodHead {
		if strings.HasPrefix(path, "/api/members/invitations") || path == "/api/mcp/audit" ||
			path == "/api/audit" || path == "/api/audit/export" || path == "/api/plugins" || path == "/api/data-export" {
			return store.RoleAdmin
		}
		if path == "/api/config/keys" { // who holds a key for the account's configuration
			return store.RoleMember
		}
		return store.RoleViewer
	}
	if !strings.HasPrefix(path, "/api/") {
		// Embedded UIs: Grafana enforces the role it receives.
		return store.RoleViewer
	}
	switch {
	case viewerWrites[path], dashboardStarPath(path):
		return store.RoleViewer
	case ownerPaths[path]:
		return store.RoleOwner
	}
	for _, p := range memberPrefixes {
		if path == p || strings.HasPrefix(path, p+"/") {
			return store.RoleMember
		}
	}
	return store.RoleAdmin
}

// dashboardStarPath is /api/dashboards/{id}/star: a star is personal, so
// any role sets its own.
func dashboardStarPath(path string) bool {
	id, ok := strings.CutSuffix(strings.TrimPrefix(path, "/api/dashboards/"), "/star")
	return ok && strings.HasPrefix(path, "/api/dashboards/") && id != "" && !strings.Contains(id, "/")
}

// grafanaRole maps an account role to the Grafana org role.
func grafanaRole(role string) string {
	if role == store.RoleViewer {
		return "Viewer"
	}
	return "Editor" // datasources and settings stay provisioned by the platform
}

const roleCacheTTL = 5 * time.Second

type roleEntry struct {
	role string
	err  error
	at   time.Time
}

// roleCache keeps memberships for a few seconds so every request does not
// hit PostgreSQL.
type roleCache struct {
	lookup func(ctx context.Context, tenant, user string) (string, error)
	mu     sync.Mutex
	m      map[[2]string]roleEntry
	now    func() time.Time
}

func newRoleCache(lookup func(ctx context.Context, tenant, user string) (string, error)) *roleCache {
	return &roleCache{lookup: lookup, m: map[[2]string]roleEntry{}, now: time.Now}
}

func (c *roleCache) get(ctx context.Context, tenant, user string) (string, error) {
	k := [2]string{tenant, user}
	c.mu.Lock()
	e, ok := c.m[k]
	c.mu.Unlock()
	if ok && c.now().Sub(e.at) < roleCacheTTL {
		return e.role, e.err
	}
	role, err := c.lookup(ctx, tenant, user)
	if err != nil && !errors.Is(err, store.ErrNoAccess) {
		return "", err // transient: not cached
	}
	c.mu.Lock()
	if len(c.m) > 50_000 {
		c.m = map[[2]string]roleEntry{} // bound memory
	}
	c.m[k] = roleEntry{role: role, err: err, at: c.now()}
	c.mu.Unlock()
	return role, err
}

// clearTenant forgets every member of tenant (a profile they share changed).
func (c *roleCache) clearTenant(tenant string) {
	c.mu.Lock()
	for k := range c.m {
		if k[0] == tenant {
			delete(c.m, k)
		}
	}
	c.mu.Unlock()
}

func (c *roleCache) forget(tenant, user string) {
	c.mu.Lock()
	delete(c.m, [2]string{tenant, user})
	c.mu.Unlock()
}
