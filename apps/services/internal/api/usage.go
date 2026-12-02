package api

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// usageLimits is the limits side of the Usage page: per-signal shares,
// ceilings and retention, the pool and the series limit. Zero: no limit.
type usageLimits struct {
	Plan                  string
	PoolBytes             int64
	MaxRetentionDays      int
	Pool                  []signals.Signal // the signals that share the pool
	Signals               map[signals.Signal]signalLimit
	HourlySeries          int
	MetricPointsPerMinute int64
	// Compression is the assumed ratio of received to stored bytes before
	// the account's own ratio is measured.
	Compression float64
}

type signalLimit struct {
	StorageBytes  int64
	DailyBytes    int64
	RetentionDays int
}

// defaultCompression is the conservative received/stored ratio used before
// a measurement exists.
const defaultCompression = 5

func (u usageLimits) inPool(sig signals.Signal) bool { return slices.Contains(u.Pool, sig) }

// effectiveDays is how far back a share of share bytes reaches when the
// signal grows by rate bytes per day, capped by maxDays.
func effectiveDays(share int64, rate float64, maxDays int) float64 {
	if rate <= 0 {
		return float64(maxDays)
	}
	return math.Min(float64(maxDays), float64(share)/rate)
}

type SignalUsage struct {
	Signal signals.Signal `json:"signal"`
	// StorageBytes is nil when storage is not measured (no usage reporter,
	// e.g. make dev): "unknown" must never be shown as 0 B.
	StorageBytes *int64 `json:"storage_bytes"`
	// StoredEstimate is what the signal should hold on disk now, from the
	// bytes received over the retention and the compression (measured, or
	// usageLimits.Compression): shown when StorageBytes is not measured.
	StoredEstimate int64 `json:"stored_estimate"`
	// StorageLimit is the signal's share of the pool (pool signals) or its
	// own allowance; when it is full the oldest data goes.
	StorageLimit  int64 `json:"storage_limit"`
	RetentionDays int   `json:"retention_days"`
	InPool        bool  `json:"in_pool"`
	// StoredPerDay is how much the signal grows on disk per day at the
	// recent ingest rate; EffectiveDays how far back its share reaches.
	StoredPerDay  float64  `json:"stored_per_day"`
	EffectiveDays *float64 `json:"effective_days"`
	// DailyLimit is the ingest ceiling per UTC day; TodayBytes what came today.
	DailyLimit  int64   `json:"daily_limit"`
	TodayBytes  int64   `json:"today_bytes"`
	MonthBytes  int64   `json:"month_bytes"`
	MonthItems  int64   `json:"month_items"` // records this month: spans, lines, datapoints, events, sessions
	BytesPerSec float64 `json:"bytes_per_sec"`
	ItemsPerSec float64 `json:"items_per_sec"`
	Blocked     string  `json:"blocked,omitempty"` // block reason, empty when allowed
}

// PoolUsage is the storage pool of the account and how it is split.
type PoolUsage struct {
	Bytes     int64 `json:"bytes"`
	UsedBytes int64 `json:"used_bytes"`
	// EstimatedBytes adds the estimates of the signals whose storage is not
	// measured (see SignalUsage.StoredEstimate).
	EstimatedBytes   int64                    `json:"estimated_bytes"`
	MaxRetentionDays int                      `json:"max_retention_days"`
	Shares           map[signals.Signal]int64 `json:"shares"`
	// EffectiveDays is the shortest history among the pool signals in use.
	EffectiveDays *float64 `json:"effective_days"`
	// Extra is what the edition adds about the pool (extension
	// Registrar.Usage), merged into this object.
	Extra map[string]any `json:"-"`
}

// MarshalJSON merges Extra into the pool object.
func (p PoolUsage) MarshalJSON() ([]byte, error) {
	type plain PoolUsage
	b, err := json.Marshal(plain(p))
	if err != nil || len(p.Extra) == 0 {
		return b, err
	}
	m := map[string]any{}
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	for k, v := range p.Extra {
		m[k] = v
	}
	return json.Marshal(m)
}

type Usage struct {
	At                    time.Time     `json:"at"`
	Status                string        `json:"status"`
	Plan                  string        `json:"plan"`
	MonthBytes            int64         `json:"month_bytes"`
	MonthItems            int64         `json:"month_items"`
	Pool                  PoolUsage     `json:"pool"`
	Signals               []SignalUsage `json:"signals"`
	ActiveSeries          *int64        `json:"active_series"`
	MetricPointsPerMinute int64         `json:"metric_points_per_minute"`
	SeriesLimit           int           `json:"series_limit"`
	SeriesDropped         float64       `json:"series_dropped"`
}

func (s *Server) snapshot(ctx context.Context, tenantID string) (Usage, error) {
	t, err := s.store.Tenant(ctx, tenantID)
	if err != nil {
		return Usage{}, err
	}
	p := s.usageLimits(ctx, t)
	pipe := s.rdb.Pipeline()
	live := pipe.HGetAll(ctx, keys.Live(tenantID))
	storage := pipe.HGetAll(ctx, keys.Storage(tenantID))
	quota := map[signals.Signal]interface{ Val() string }{}
	for _, sig := range signals.All {
		quota[sig] = pipe.Get(ctx, keys.Quota(tenantID, string(sig)))
	}
	_, _ = pipe.Exec(ctx) // missing keys are fine; values default to zero
	lv, st := live.Val(), storage.Val()
	items, err := s.store.MonthItems(ctx, tenantID)
	if err != nil {
		return Usage{}, err
	}
	monthly, err := s.store.MonthBytesBySignal(ctx, tenantID)
	if err != nil {
		return Usage{}, err
	}
	f := func(m map[string]string, k string) float64 { v, _ := strconv.ParseFloat(m[k], 64); return v }
	rates, err := s.storedRates(ctx, t, p, st)
	if err != nil {
		return Usage{}, err
	}

	u := Usage{At: time.Now().UTC(), Status: t.Status, Plan: p.Plan, ActiveSeries: measured(st, "active_series"), SeriesLimit: p.HourlySeries, MetricPointsPerMinute: p.MetricPointsPerMinute, SeriesDropped: f(st, "series_dropped")}
	u.Pool = PoolUsage{Bytes: p.PoolBytes, MaxRetentionDays: p.MaxRetentionDays, Shares: map[signals.Signal]int64{}}
	// How the edition splits the pool, as it keeps it (extension Registrar.Usage).
	if u.Pool.Extra, err = s.usageFields(ctx, t.ID); err != nil {
		return Usage{}, err
	}
	for _, sig := range signals.All {
		lim := p.Signals[sig]
		su := SignalUsage{
			Signal: sig, StorageLimit: lim.StorageBytes, RetentionDays: lim.RetentionDays, InPool: p.inPool(sig),
			StorageBytes:   measured(st, string(sig)),
			MonthBytes:     monthly[string(sig)],
			MonthItems:     items[string(sig)],
			BytesPerSec:    f(lv, string(sig)+":bps"),
			ItemsPerSec:    f(lv, string(sig)+":ips"),
			Blocked:        quota[sig].Val(),
			DailyLimit:     lim.DailyBytes,
			TodayBytes:     rates.today[sig],
			StoredEstimate: rates.estimate[sig],
		}
		if sig == signals.Sessions {
			// Counted by the rum-collector straight into usage_day, not by
			// the Flink usage aggregator, so the month total comes from there.
			if n, err := s.rum.MonthBytes(ctx, tenantID); err == nil {
				su.MonthBytes = n
			}
		}
		if su.InPool {
			su.StoredPerDay = rates.stored[sig]
			d := effectiveDays(lim.StorageBytes, rates.stored[sig], lim.RetentionDays)
			su.EffectiveDays = &d
			u.Pool.Shares[sig] = lim.StorageBytes
			if su.StorageBytes != nil {
				u.Pool.UsedBytes += *su.StorageBytes
			} else {
				u.Pool.EstimatedBytes += su.StoredEstimate
			}
			if rates.stored[sig] > 0 && (u.Pool.EffectiveDays == nil || d < *u.Pool.EffectiveDays) {
				u.Pool.EffectiveDays = &d
			}
		}
		u.MonthBytes += su.MonthBytes
		u.MonthItems += su.MonthItems
		u.Signals = append(u.Signals, su)
	}
	return u, nil
}

type poolRates struct {
	stored map[signals.Signal]float64 // stored bytes per day
	today  map[signals.Signal]int64   // uncompressed bytes ingested today
	// estimate: stored bytes expected now (received within the retention,
	// capped by the share, over the compression).
	estimate map[signals.Signal]int64
}

// RateWindowDays is how many days of usage the rates average over.
const RateWindowDays = 7

// storedRates estimates how fast each pool signal grows on disk: the
// average uncompressed bytes per day of the last days, divided by the
// account's measured compression (uncompressed bytes still retained over
// what is on disk), or usageLimits.Compression before there is a measurement.
func (s *Server) storedRates(ctx context.Context, t store.Tenant, p usageLimits, storage map[string]string) (poolRates, error) {
	out := poolRates{stored: map[signals.Signal]float64{}, today: map[signals.Signal]int64{}, estimate: map[signals.Signal]int64{}}
	now := time.Now().UTC()
	recent, err := s.store.VolumesSince(ctx, t.ID, now.AddDate(0, 0, -(RateWindowDays-1)))
	if err != nil {
		return out, err
	}
	retained, err := s.store.VolumesSince(ctx, t.ID, now.AddDate(0, 0, -(p.MaxRetentionDays-1)))
	if err != nil {
		return out, err
	}
	for sig, v := range recent {
		out.today[sig] = v.Today
	}
	for _, sig := range p.Pool {
		ratio := p.Compression
		if onDisk := measured(storage, string(sig)); onDisk != nil && *onDisk > 0 && retained[sig].Bytes > 0 {
			ratio = float64(retained[sig].Bytes) / float64(*onDisk)
			ratio = max(1, min(ratio, 50)) // guard against early, noisy measurements
		}
		if b := retained[sig].Bytes; b > 0 {
			est := int64(float64(b) / ratio)
			if share := p.Signals[sig].StorageBytes; share > 0 && est > share {
				est = share // a full share deletes its oldest data
			}
			out.estimate[sig] = est
		}
		v := recent[sig]
		if v.Bytes <= 0 || v.Days == 0 {
			continue
		}
		out.stored[sig] = float64(v.Bytes) / float64(v.Days) / ratio
	}
	return out, nil
}

// measured returns the stored value of field k, or nil when the reporter
// did not publish it.
func measured(m map[string]string, k string) *int64 {
	v, ok := m[k]
	if !ok {
		return nil
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil {
		return nil
	}
	i := int64(n)
	return &i
}

func (s *Server) usage(w http.ResponseWriter, r *http.Request, sess Session) {
	u, err := s.snapshot(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// usageStream pushes a snapshot every 5 s over Server-Sent Events.
func (s *Server) usageStream(w http.ResponseWriter, r *http.Request, sess Session) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		u, err := s.snapshot(r.Context(), sess.TenantID)
		if err == nil {
			b, _ := jsonMarshal(u)
			fmt.Fprintf(w, "event: usage\ndata: %s\n\n", b)
			flusher.Flush()
		}
		select {
		case <-r.Context().Done():
			return
		case <-tick.C:
		}
	}
}

func (s *Server) usageHistory(w http.ResponseWriter, r *http.Request, sess Session) {
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	if days <= 0 || days > 90 {
		days = 30
	}
	rows, err := s.store.UsageDays(r.Context(), sess.TenantID, days)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if rows == nil {
		rows = []store.UsageDay{}
	}
	writeJSON(w, http.StatusOK, rows)
}

func (s *Server) insights(w http.ResponseWriter, r *http.Request, sess Session) {
	ctx := r.Context()
	snap, _ := s.rdb.HGetAll(ctx, keys.Insights(sess.TenantID)).Result()
	services, err := s.store.Services(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if services == nil {
		services = []store.Service{}
	}
	nums := map[string]float64{}
	for k, v := range snap {
		if f, err := strconv.ParseFloat(v, 64); err == nil {
			nums[k] = f
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"snapshot": nums, "services": services})
}
