package edition

import (
	"context"
	"fmt"
	"net/url"
	"strings"
)

// Size is how big the stores of an organization should be. The community
// edition ignores it (one fixed stack); the cloud derives it from the plan.
type Size struct {
	Plan string // plan id the stack is sized for
	// Events is true when the organization uses the events store.
	Events bool
}

// Readiness is what Ready reports about an organization's stores.
type Readiness struct {
	Ready bool
	// Down lists the components that do not answer yet (when known).
	Down []string
}

// Provisioner creates, resizes and removes the stores of an organization,
// and reports when they are ready to take data.
//
// In the cloud each organization has its own stack (a t-<id> namespace)
// created by tenant-sync. In the community edition the stores are one fixed
// stack shared by the single organization, always there.
type Provisioner interface {
	Provision(ctx context.Context, org string, size Size) error
	Resize(ctx context.Context, org string, size Size) error
	Remove(ctx context.Context, org string) error
	Ready(ctx context.Context, org string) (Readiness, error)
}

// Components are the stores an organization reads and writes, by name.
var Components = []string{"metrics", "traces", "logs", "events", "grafana", "jaeger"}

// FixedStores is the community Provisioner: one stack of stores at fixed
// URLs, always ready. Provision, Resize and Remove have nothing to do.
type FixedStores struct {
	// URLs maps a component name to its base URL. A component missing from
	// the map is not deployed (the portal hides what needs it).
	URLs map[string]string
}

func (FixedStores) Provision(context.Context, string, Size) error { return nil }
func (FixedStores) Resize(context.Context, string, Size) error    { return nil }
func (FixedStores) Remove(context.Context, string) error          { return nil }

// Ready implements Provisioner: the fixed stores are always ready. Whether
// each one answers is shown by the health page, not by provisioning.
func (FixedStores) Ready(context.Context, string) (Readiness, error) {
	return Readiness{Ready: true}, nil
}

// Spec renders the stores as a TENANT_BACKENDS value.
func (f FixedStores) Spec() string {
	parts := []string{}
	for _, c := range Components {
		if u, ok := f.URLs[c]; ok {
			parts = append(parts, c+"="+u)
		}
	}
	return strings.Join(parts, ",")
}

// ParseStores reads "metrics=http://metrics:8428,traces=..." (TENANT_BACKENDS).
// Empty returns nil.
func ParseStores(spec string) (map[string]string, error) {
	spec = strings.TrimSpace(spec)
	if spec == "" {
		return nil, nil
	}
	known := map[string]bool{}
	for _, c := range Components {
		known[c] = true
	}
	m := map[string]string{}
	for _, pair := range strings.Split(spec, ",") {
		name, raw, ok := strings.Cut(strings.TrimSpace(pair), "=")
		if !ok || !known[name] {
			return nil, fmt.Errorf("TENANT_BACKENDS: unknown component in %q", pair)
		}
		if _, dup := m[name]; dup {
			return nil, fmt.Errorf("TENANT_BACKENDS: %s listed twice", name)
		}
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" {
			return nil, fmt.Errorf("TENANT_BACKENDS: %s needs a base URL like http://host:port, got %q", name, raw)
		}
		m[name] = strings.TrimSuffix(raw, "/")
	}
	return m, nil
}
