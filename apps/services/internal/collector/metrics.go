package collector

import "github.com/nochaosio/nochaos/apps/services/internal/metrics"

// collectorMetrics are the static series of the ingest path, bound once.
type collectorMetrics struct {
	rejectedQuota      *metrics.Counter
	rejectedObjstore   *metrics.Counter
	rejectedInvalid    *metrics.Counter
	rejectedClosed     *metrics.Counter
	rejectedSessionCap *metrics.Counter
	rejectedInternal   *metrics.Counter
	events             *metrics.Counter
	bytes              *metrics.Counter
	sessionsReplay     *metrics.Counter
	sessionsNoReplay   *metrics.Counter
}

func newCollectorMetrics(m *metrics.Registry) collectorMetrics {
	reject := func(reason string) *metrics.Counter { return m.Counter("oop_rum_rejected_total", "reason", reason) }
	return collectorMetrics{
		rejectedQuota:      reject("quota"),
		rejectedObjstore:   reject("objstore"),
		rejectedInvalid:    reject("invalid"),
		rejectedClosed:     reject("closed"),
		rejectedSessionCap: reject("session_cap"),
		rejectedInternal:   reject("internal"),
		events:             m.Counter("oop_rum_events_total"),
		bytes:              m.Counter("oop_rum_bytes_total"),
		sessionsReplay:     m.Counter("oop_rum_sessions_created_total", "replay", "true"),
		sessionsNoReplay:   m.Counter("oop_rum_sessions_created_total", "replay", "false"),
	}
}

func (c *collectorMetrics) sessionsCreated(replay bool) *metrics.Counter {
	if replay {
		return c.sessionsReplay
	}
	return c.sessionsNoReplay
}
