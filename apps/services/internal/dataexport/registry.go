package dataexport

import (
	"context"
	"log/slog"
	"sync/atomic"
	"time"
)

// Registry holds every enabled destination in memory, so the record path
// never waits on PostgreSQL. It reloads every Interval and when Reload is
// called (the API publishes ChanChanged on every change).
type Registry struct {
	Load     func(ctx context.Context) ([]Destination, map[string]error, error)
	Interval time.Duration
	Log      *slog.Logger
	// Failed receives the organizations whose destination cannot be used
	// (a secret that does not open), to show the error in the portal.
	Failed func(tenant string, err error)

	m      atomic.Pointer[map[string]Destination]
	reload chan struct{}
}

// NewRegistry returns a Registry that loads from st.
func NewRegistry(st *Store, log *slog.Logger) *Registry {
	return &Registry{Load: st.Enabled, Interval: 30 * time.Second, Log: log, reload: make(chan struct{}, 1)}
}

// Lookup implements Destinations.
func (r *Registry) Lookup(tenant string) (Destination, bool) {
	m := r.m.Load()
	if m == nil {
		return Destination{}, false
	}
	d, ok := (*m)[tenant]
	return d, ok
}

// Len is how many destinations are enabled.
func (r *Registry) Len() int {
	if m := r.m.Load(); m != nil {
		return len(*m)
	}
	return 0
}

// Reload asks for a reload without waiting for it.
func (r *Registry) Reload() {
	select {
	case r.reload <- struct{}{}:
	default:
	}
}

// Refresh loads once. On error the previous destinations stay.
func (r *Registry) Refresh(ctx context.Context) error {
	ds, failed, err := r.Load(ctx)
	if err != nil {
		return err
	}
	m := make(map[string]Destination, len(ds))
	for _, d := range ds {
		m[d.TenantID] = d
	}
	r.m.Store(&m)
	for t, ferr := range failed {
		if r.Failed != nil {
			r.Failed(t, ferr)
		}
	}
	return nil
}

// Watch refreshes until ctx is done.
func (r *Registry) Watch(ctx context.Context) {
	if r.reload == nil {
		r.reload = make(chan struct{}, 1)
	}
	t := time.NewTicker(r.Interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-r.reload:
		}
		if err := r.Refresh(ctx); err != nil && ctx.Err() == nil {
			r.Log.Warn("reload data export destinations", "err", err)
		}
	}
}
