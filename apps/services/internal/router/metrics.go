package router

import (
	"strconv"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// routerMetrics holds the series of the request path, bound once so that a
// request only touches atomics.
type routerMetrics struct {
	m *metrics.Registry

	privacyErrors         *metrics.Counter
	rejectedDecode        *metrics.Counter
	rejectedBody          *metrics.Counter
	rejectedTenant        *metrics.Counter
	rejectedNoTenant      *metrics.Counter
	rejectedNoTenantAttr  *metrics.Counter
	droppedNotDeployed    *metrics.Counter
	droppedTenantInactive *metrics.Counter
	exphistDownscaled     *metrics.Counter

	maskedBySignal map[string]*metrics.Counter
	backends       map[string]*backendMetrics
}

type backendMetrics struct {
	name        string
	m           *metrics.Registry
	duration    *metrics.Histogram
	noBackend   *metrics.Counter
	unreachable *metrics.Counter
	classes     [10]*metrics.Counter // result="<status/100>xx"
	bytes       *metrics.Counter
	dropped     *metrics.Counter
}

func newRouterMetrics(m *metrics.Registry) *routerMetrics {
	reject := func(reason string) *metrics.Counter { return m.Counter("oop_router_rejected_total", "reason", reason) }
	drop := func(reason string) *metrics.Counter { return m.Counter("oop_router_dropped_total", "reason", reason) }
	rm := &routerMetrics{
		m:                     m,
		privacyErrors:         m.Counter("oop_router_privacy_errors_total"),
		rejectedDecode:        reject("decode"),
		rejectedBody:          reject("body"),
		rejectedTenant:        reject("tenant"),
		rejectedNoTenant:      reject("no_tenant"),
		rejectedNoTenantAttr:  reject("no_tenant_attr"),
		droppedNotDeployed:    drop("not_deployed"),
		droppedTenantInactive: drop("tenant_inactive"),
		exphistDownscaled:     m.Counter("oop_router_exphist_downscaled_total"),
		maskedBySignal:        map[string]*metrics.Counter{},
		backends:              map[string]*backendMetrics{},
	}
	for path, r := range routes {
		signal := path[len("/v1/"):]
		rm.maskedBySignal[signal] = m.Counter("oop_router_privacy_masked_total", "signal", signal)
		rm.backends[r.component.Name] = newBackendMetrics(m, r.component.Name)
	}
	return rm
}

func newBackendMetrics(m *metrics.Registry, name string) *backendMetrics {
	b := &backendMetrics{
		name:        name,
		m:           m,
		duration:    m.Histogram("oop_router_forward_duration_seconds", "backend", name),
		noBackend:   m.Counter("oop_router_forward_total", "backend", name, "result", "no_backend"),
		unreachable: m.Counter("oop_router_forward_total", "backend", name, "result", "unreachable"),
		bytes:       m.Counter("oop_router_forward_bytes_total", "backend", name),
		dropped:     m.Counter("oop_router_dropped_total", "backend", name),
	}
	for i := range b.classes {
		b.classes[i] = m.Counter("oop_router_forward_total", "backend", name, "result", strconv.Itoa(i)+"xx")
	}
	return b
}

func (rm *routerMetrics) masked(signal string) *metrics.Counter {
	if c, ok := rm.maskedBySignal[signal]; ok {
		return c
	}
	return rm.m.Counter("oop_router_privacy_masked_total", "signal", signal)
}

func (rm *routerMetrics) backend(name string) *backendMetrics {
	if b, ok := rm.backends[name]; ok {
		return b
	}
	return newBackendMetrics(rm.m, name)
}

// result is the forward counter of an answered request, by status class.
func (b *backendMetrics) result(status int) *metrics.Counter {
	if c := status / 100; c >= 0 && c < len(b.classes) {
		return b.classes[c]
	}
	return b.m.Counter("oop_router_forward_total", "backend", b.name, "result", strconv.Itoa(status/100)+"xx")
}
