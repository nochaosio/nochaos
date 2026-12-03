package edition

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Signal is a kind of telemetry (pkg/signals, the shared vocabulary).
type Signal = signals.Signal

const (
	Metrics  = signals.Metrics
	Traces   = signals.Traces
	Logs     = signals.Logs
	Events   = signals.Events
	Sessions = signals.Sessions
)

// Account is what the platform knows about an organization when it asks
// for its limits. Only ID is meaningful in the community edition.
type Account struct {
	ID   string // the organization (tenant) id
	Plan string // the edition's plan id (tenants.plan_id); empty when unknown
	Kind string // personal or company
	// EventsEnabled is true once the organization's events store exists.
	EventsEnabled bool
	// Own asks for the organization's own limits, with whatever the edition
	// keeps about it in its own tables, instead of the defaults of Plan
	// (cheap and cacheable, what the ingestion path asks).
	Own bool
}

// RUM is what real user monitoring may record.
type RUM struct {
	Replay          bool  // session recordings are kept
	MaxSessionBytes int64 // compressed bytes per recording; 0 = no limit
	MaxSessionHours int   // hard cap on one recording; 0 = no limit
}

// Quota is what one organization may use. A zero number means "no limit".
//
// Commercial limits (members, alert rules, daily ingest, storage shares)
// come from another edition's Limits and are zero in the community edition.
// Technical safety guards (request rate, cardinality, environments)
// exist in both editions: the community edition reads them from the
// installation's configuration (Guards).
type Quota struct {
	// Commercial is true when the numbers come from a plan (cloud).
	Commercial bool
	// Plan names the plan the numbers come from ("" in community);
	// PlanName is its display name.
	Plan     string
	PlanName string

	Members      int // members plus open invitations
	Environments int
	AlertRules   int
	// Probe limits (synthetics): how many probes and how often.
	MaxProbes         int
	MinProbeIntervalS int

	// RetentionDays is how long each signal is kept, and how far back a
	// query may read. Missing or 0: not limited by the platform.
	RetentionDays map[Signal]int
	// StorageBytes is the share each signal may hold on disk. Missing or 0:
	// not limited by the platform (the stores' own retention applies).
	StorageBytes map[Signal]int64

	// Admission meters every ingestion request against DailyBytes and
	// MetricPointsPerMinute (cloud). False: no admission by volume.
	Admission             bool
	DailyBytes            map[Signal]int64
	MetricPointsPerMinute int64

	// Technical guards, in both editions.
	RateLimitRPS int // ingestion requests per second for the organization
	HourlySeries int // new metric series per hour (cardinality)
	DailySeries  int // new metric series per day (cardinality)

	RUM RUM

	// DataExport lets the organization copy its telemetry to its own bucket
	// (docs/data-export.md). Always on in the community edition; a plan
	// decides in the cloud.
	DataExport bool

	// Pool is the storage some signals share (cloud). Zero: no pool.
	Pool Pool
}

// Pool is a storage pool split between signals (the cloud's plans). The
// Usage page shows each signal's share (StorageBytes) of it.
type Pool struct {
	Bytes            int64    // the whole pool
	MaxRetentionDays int      // the longest a pool signal may keep data
	Signals          []Signal // the signals that share it
	// Compression is the assumed ratio of received to stored bytes before
	// an organization's own ratio is measured.
	Compression float64
}

// Retention returns the retention of a signal in days (0: not limited).
func (q Quota) Retention(s Signal) int { return q.RetentionDays[s] }

// Storage returns the storage share of a signal (0: not limited).
func (q Quota) Storage(s Signal) int64 { return q.StorageBytes[s] }

// Limits answers what an organization may use. Every place in the platform
// that used to read a plan asks this interface instead.
//
// Implementations must be cheap and safe for concurrent use: the ingestion
// path (authz) asks on every request.
type Limits interface {
	Quota(ctx context.Context, a Account) (Quota, error)
}

// Guards are the technical safety limits of an installation, independent of
// any plan. Zero disables a guard.
type Guards struct {
	// RateLimitRPS caps ingestion requests per second per organization
	// (RATE_LIMIT_RPS).
	RateLimitRPS int
	// HourlySeries and DailySeries cap new metric series (cardinality
	// protection) where the platform enforces them (MAX_HOURLY_SERIES,
	// MAX_DAILY_SERIES). The fixed metrics store applies its own flags too.
	HourlySeries int
	DailySeries  int
	// RetentionDays is how long the fixed stores keep data (RETENTION_DAYS);
	// queries further back are refused. 0: not limited by the platform.
	RetentionDays int
	// Replay keeps session recordings (on by default in the community edition).
	Replay bool
	// MaxSessionBytes and MaxSessionHours bound one recording.
	MaxSessionBytes int64
	MaxSessionHours int
	// MaxEnvironments caps the environments of an organization
	// (MAX_ENVIRONMENTS), so a runaway script cannot create them without end.
	MaxEnvironments int
}

// DefaultGuards are the community defaults: no commercial limit, generous
// technical guards that stop a runaway client before it hurts the stores.
func DefaultGuards() Guards {
	return Guards{RateLimitRPS: 1000, Replay: true, MaxSessionBytes: 16 << 20, MaxSessionHours: 4, MaxEnvironments: 100}
}

// NoLimits is the community Limits: no commercial limit, only the guards.
type NoLimits struct{ Guards Guards }

// Quota implements Limits.
func (n NoLimits) Quota(context.Context, Account) (Quota, error) {
	q := Quota{
		RateLimitRPS: n.Guards.RateLimitRPS,
		Environments: n.Guards.MaxEnvironments,
		HourlySeries: n.Guards.HourlySeries,
		DailySeries:  n.Guards.DailySeries,
		RUM:          RUM{Replay: n.Guards.Replay, MaxSessionBytes: n.Guards.MaxSessionBytes, MaxSessionHours: n.Guards.MaxSessionHours},
		DataExport:   true,
	}
	if d := n.Guards.RetentionDays; d > 0 {
		q.RetentionDays = map[Signal]int{Metrics: d, Traces: d, Logs: d, Events: d, Sessions: d}
	}
	return q, nil
}

// QuotaOf asks l, treating a nil Limits as the community default (no
// commercial limit, default guards).
func QuotaOf(ctx context.Context, l Limits, a Account) (Quota, error) {
	if l == nil {
		l = NoLimits{Guards: DefaultGuards()}
	}
	return l.Quota(ctx, a)
}

// DatabaseLimits is a Limits that reads tables of its own: every service
// hands it the platform's database (Bind) before it asks the first Quota.
type DatabaseLimits interface {
	Limits
	Bind(db *pgxpool.Pool)
}

// BindLimits hands db to l when l reads tables of its own.
func BindLimits(l Limits, db *pgxpool.Pool) {
	if b, ok := l.(DatabaseLimits); ok && db != nil {
		b.Bind(db)
	}
}
