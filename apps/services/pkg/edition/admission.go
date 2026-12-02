package edition

import (
	"context"
	"errors"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// ErrInactive is what Admission.Admit returns when its durable record says
// the organization may not ingest (suspended or deleted since the token
// was cached). authz answers 403 status_inactive.
var ErrInactive = errors.New("account suspended or deleted")

// Admission meters ingestion against volume allowances (daily bytes,
// metric points per minute) that the edition's Limits set.
// The community edition has none (nil): only the platform's own guards
// (token, status, rate limit, payload limits) decide.
//
// authz asks Admit for every request of an organization whose Quota has
// Admission set, after its own checks passed, with the request's metered
// amount. Implementations must be safe for concurrent use and fast: they
// sit on the ingestion path.
type Admission interface {
	// Admit reports whether amount more units of signal fit the
	// organization's allowance now: decoded payload bytes, or data points
	// for Metrics. False is answered 429 (daily_ceiling, metric_frequency).
	Admit(ctx context.Context, org string, signal signals.Signal, amount int64) (bool, error)
	// Forget drops what is held locally for org: its plan or status changed.
	Forget(org string)
	// Run does the background work (returning idle allowance) until ctx is
	// done.
	Run(ctx context.Context)
	// Close hands back everything held, on graceful shutdown.
	Close(ctx context.Context)
}
