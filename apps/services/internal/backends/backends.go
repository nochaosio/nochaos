// Package backends describes the services that exist in each t-<id> namespace.
// It is the contract between the tenant-stack chart, tenant-router and the API.
package backends

import (
	"fmt"

	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

type Component struct {
	Name       string // Service name inside the tenant namespace
	Port       int
	HealthPath string
	Optional   bool // only exists when the tenant enables it (events)
}

var (
	// Probed through the read path: in the metrics cluster (company plans)
	// /health is answered by vmauth alone, before any vmstorage is ready.
	Metrics = Component{"metrics", 8428, "/api/v1/labels?limit=1", false}
	Traces  = Component{"traces", 10428, "/health", false}
	Logs    = Component{"logs", 9428, "/health", false}
	Events  = Component{"events", 8123, "/ping", true}
	Grafana = Component{"grafana", 3000, "/grafana/api/health", false}
	Jaeger  = Component{"jaeger", 8080, "/jaeger/healthz", false}

	All = []Component{Metrics, Traces, Logs, Events, Grafana, Jaeger}
)

// ClusterDomain can be overridden in tests.
var ClusterDomain = "svc.cluster.local"

// shared, when set, replaces the per-tenant namespaces: every tenant uses
// the same base URL for a component (the fixed stores of the community
// edition, or one shared stack in make dev), and a component missing from
// the map is not deployed at all. Nil (the cloud cluster): every component
// lives in each t-<id> namespace. Set once at startup by Configure.
var shared map[string]string

// Configure reads TENANT_BACKENDS, "metrics=http://metrics:8428,traces=..."
// (edition.ParseStores). Empty keeps the per-tenant namespaces.
func Configure(spec string) error {
	m, err := edition.ParseStores(spec)
	if err != nil {
		return err
	}
	shared = m
	return nil
}

// Deployed reports whether the component exists for tenants. Only a shared
// stack (make dev) can leave components out.
func (c Component) Deployed() bool {
	if shared == nil {
		return true
	}
	_, ok := shared[c.Name]
	return ok
}

// URL is the component base URL: http://<name>.t-<id>.svc.cluster.local:<port>,
// or the shared address when Configure set one. Empty when not deployed.
func (c Component) URL(tenantID string) string {
	if shared != nil {
		return shared[c.Name]
	}
	return fmt.Sprintf("http://%s.%s.%s:%d", c.Name, ids.Namespace(tenantID), ClusterDomain, c.Port)
}
