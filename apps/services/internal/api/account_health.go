package api

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

func defaultBackendURL(component, tenant string) string {
	for _, c := range backends.All {
		if c.Name == component {
			return c.URL(tenant)
		}
	}
	return ""
}

type ComponentHealth struct {
	Component string `json:"component"`
	Status    string `json:"status"` // ok, down, disabled
	LatencyMS int64  `json:"latency_ms"`
	Detail    string `json:"detail,omitempty"`
}

// probe checks every tenant component in parallel. Events (ClickHouse) is
// only expected when the tenant enabled it.
func (s *Server) probe(ctx context.Context, tenant string, eventsEnabled bool) []ComponentHealth {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out := make([]ComponentHealth, len(backends.All))
	var wg sync.WaitGroup
	for i, c := range backends.All {
		out[i] = ComponentHealth{Component: c.Name}
		if (c.Optional && !eventsEnabled) || !c.Deployed() {
			out[i].Status = "disabled"
			continue
		}
		wg.Add(1)
		go func(i int, c backends.Component) {
			defer wg.Done()
			start := time.Now()
			req, _ := http.NewRequestWithContext(ctx, http.MethodGet, s.backendURL(c.Name, tenant)+c.HealthPath, nil)
			resp, err := s.client.Do(req)
			out[i].LatencyMS = time.Since(start).Milliseconds()
			switch {
			case err != nil:
				out[i].Status, out[i].Detail = "down", "unreachable"
			case resp.StatusCode >= 300:
				out[i].Status, out[i].Detail = "down", fmt.Sprintf("HTTP %d", resp.StatusCode)
			default:
				out[i].Status = "ok"
			}
			if resp != nil {
				resp.Body.Close()
			}
		}(i, c)
	}
	wg.Wait()
	return out
}

func allHealthy(hs []ComponentHealth) bool {
	for _, h := range hs {
		if h.Status == "down" {
			return false
		}
	}
	return true
}

func (s *Server) health(w http.ResponseWriter, r *http.Request, sess Session) {
	t, err := s.store.Tenant(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":     t.Status,
		"components": s.probe(r.Context(), t.ID, t.EventsEnabled),
	})
}
