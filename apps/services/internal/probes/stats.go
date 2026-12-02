package probes

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
)

// Tick is one check in a status strip: when, whether it passed, how long.
type Tick struct {
	At         time.Time `json:"at"`
	Success    bool      `json:"success"`
	DurationMs float64   `json:"duration_ms"`
}

// Summary is what the probe list shows besides the probe's own summary.
type Summary struct {
	Checks24h int      `json:"checks_24h"`
	Uptime24h *float64 `json:"uptime_24h"` // percent; nil without checks
	Uptime7d  *float64 `json:"uptime_7d"`
	P95Ms24h  *float64 `json:"p95_ms_24h"`
	AvgMs24h  *float64 `json:"avg_ms_24h"`
	Recent    []Tick   `json:"recent"` // oldest first
}

func pct(ok, n int) *float64 {
	if n == 0 {
		return nil
	}
	v := math.Round(float64(ok)/float64(n)*100000) / 1000
	return &v
}

func rounded(v *float64) *float64 {
	if v == nil {
		return nil
	}
	r := math.Round(*v*100) / 100
	return &r
}

// Summaries computes the list figures for every probe of the tenant.
func (s *Store) Summaries(ctx context.Context, tenantID string, recent int) (map[string]*Summary, error) {
	out := map[string]*Summary{}
	get := func(id string) *Summary {
		if out[id] == nil {
			out[id] = &Summary{Recent: []Tick{}}
		}
		return out[id]
	}
	rows, err := s.DB.Query(ctx, `SELECT probe_id::text,
			count(*) FILTER (WHERE at > now() - interval '24 hours'),
			count(*) FILTER (WHERE at > now() - interval '24 hours' AND success),
			count(*), count(*) FILTER (WHERE success),
			percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE at > now() - interval '24 hours' AND success),
			avg(duration_ms) FILTER (WHERE at > now() - interval '24 hours' AND success)
		FROM probe_results WHERE tenant_id=$1 AND at > now() - interval '7 days' GROUP BY probe_id`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		var n24, ok24, n7, ok7 int
		var p95, avg *float64
		if err := rows.Scan(&id, &n24, &ok24, &n7, &ok7, &p95, &avg); err != nil {
			rows.Close()
			return nil, err
		}
		sm := get(id)
		sm.Checks24h, sm.Uptime24h, sm.Uptime7d, sm.P95Ms24h, sm.AvgMs24h = n24, pct(ok24, n24), pct(ok7, n7), rounded(p95), rounded(avg)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.DB.Query(ctx, `SELECT probe_id::text, at, success, duration_ms FROM (
			SELECT probe_id, at, success, duration_ms, row_number() OVER (PARTITION BY probe_id ORDER BY at DESC) AS rn
			FROM probe_results WHERE tenant_id=$1 AND at > now() - interval '7 days') r
		WHERE rn <= $2 ORDER BY probe_id, at`, tenantID, recent)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var t Tick
		if err := rows.Scan(&id, &t.At, &t.Success, &t.DurationMs); err != nil {
			return nil, err
		}
		sm := get(id)
		sm.Recent = append(sm.Recent, t)
	}
	return out, rows.Err()
}

// Bucket is one point of the detail charts.
type Bucket struct {
	At       time.Time `json:"at"`
	Checks   int       `json:"checks"`
	Failures int       `json:"failures"`
	AvgMs    *float64  `json:"avg_ms"`
	P95Ms    *float64  `json:"p95_ms"`
	Phases   Phases    `json:"phases"` // averages of the successful checks
}

// Incident is a stretch of consecutive failed checks.
type Incident struct {
	Start    time.Time  `json:"start"`
	End      *time.Time `json:"end"` // nil while still failing
	Checks   int        `json:"checks"`
	Error    string     `json:"error"` // the first failure's error
	Duration float64    `json:"duration_s"`
}

// Detail is the probe page: the figures, the charts and the incidents of a
// range.
type Detail struct {
	From      time.Time           `json:"from"`
	To        time.Time           `json:"to"`
	StepS     int                 `json:"step_s"`
	Checks    int                 `json:"checks"`
	Failures  int                 `json:"failures"`
	Uptime    *float64            `json:"uptime"`
	AvgMs     *float64            `json:"avg_ms"`
	P50Ms     *float64            `json:"p50_ms"`
	P95Ms     *float64            `json:"p95_ms"`
	P99Ms     *float64            `json:"p99_ms"`
	Uptimes   map[string]*float64 `json:"uptimes"` // 24h, 7d, 30d
	Buckets   []Bucket            `json:"buckets"`
	Incidents []Incident          `json:"incidents"`
	Downtime  float64             `json:"downtime_s"`
}

// steps are the bucket sizes a range is split into (at most ~120 buckets).
var steps = []int{60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400}

func stepFor(span time.Duration, interval int) int {
	for _, s := range steps {
		if s >= interval && span/time.Duration(s)/time.Second <= 120 {
			return s
		}
	}
	return steps[len(steps)-1]
}

// Detail computes the figures of one probe between from and to.
func (s *Store) Detail(ctx context.Context, p Probe, from, to time.Time) (Detail, error) {
	d := Detail{From: from.UTC(), To: to.UTC(), Buckets: []Bucket{}, Incidents: []Incident{}, Uptimes: map[string]*float64{}}
	d.StepS = stepFor(to.Sub(from), p.IntervalS)
	var avg, p50, p95, p99 *float64
	err := s.DB.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE NOT success),
			avg(duration_ms) FILTER (WHERE success),
			percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE success),
			percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE success),
			percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE success)
		FROM probe_results WHERE probe_id=$1 AND tenant_id=$2 AND at >= $3 AND at < $4`, p.ID, p.TenantID, from, to).
		Scan(&d.Checks, &d.Failures, &avg, &p50, &p95, &p99)
	if err != nil {
		return d, err
	}
	d.Uptime = pct(d.Checks-d.Failures, d.Checks)
	d.AvgMs, d.P50Ms, d.P95Ms, d.P99Ms = rounded(avg), rounded(p50), rounded(p95), rounded(p99)

	var n1, ok1, n7, ok7, n30, ok30 int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE at > now() - interval '24 hours'), count(*) FILTER (WHERE at > now() - interval '24 hours' AND success),
			count(*) FILTER (WHERE at > now() - interval '7 days'), count(*) FILTER (WHERE at > now() - interval '7 days' AND success),
			count(*), count(*) FILTER (WHERE success)
		FROM probe_results WHERE probe_id=$1 AND tenant_id=$2 AND at > now() - interval '30 days'`, p.ID, p.TenantID).Scan(&n1, &ok1, &n7, &ok7, &n30, &ok30); err != nil {
		return d, err
	}
	d.Uptimes["24h"], d.Uptimes["7d"], d.Uptimes["30d"] = pct(ok1, n1), pct(ok7, n7), pct(ok30, n30)

	rows, err := s.DB.Query(ctx, `SELECT to_timestamp(floor(extract(epoch FROM at) / $5) * $5) AS b, count(*), count(*) FILTER (WHERE NOT success),
			avg(duration_ms) FILTER (WHERE success),
			percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE success),
			avg((info->'phases'->>'resolve_ms')::float8) FILTER (WHERE success),
			avg((info->'phases'->>'connect_ms')::float8) FILTER (WHERE success),
			avg((info->'phases'->>'tls_ms')::float8) FILTER (WHERE success),
			avg((info->'phases'->>'processing_ms')::float8) FILTER (WHERE success),
			avg((info->'phases'->>'transfer_ms')::float8) FILTER (WHERE success)
		FROM probe_results WHERE probe_id=$1 AND tenant_id=$2 AND at >= $3 AND at < $4 GROUP BY b ORDER BY b`, p.ID, p.TenantID, from, to, d.StepS)
	if err != nil {
		return d, err
	}
	for rows.Next() {
		var b Bucket
		var bavg, bp95, rs, cn, tl, pr, tf *float64
		if err := rows.Scan(&b.At, &b.Checks, &b.Failures, &bavg, &bp95, &rs, &cn, &tl, &pr, &tf); err != nil {
			rows.Close()
			return d, err
		}
		b.At = b.At.UTC()
		b.AvgMs, b.P95Ms = rounded(bavg), rounded(bp95)
		val := func(v *float64) float64 {
			if v == nil {
				return 0
			}
			return math.Round(*v*100) / 100
		}
		b.Phases = Phases{Resolve: val(rs), Connect: val(cn), TLS: val(tl), Processing: val(pr), Transfer: val(tf)}
		d.Buckets = append(d.Buckets, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return d, err
	}

	// Incidents: runs of failures (gaps and islands over the ordered checks).
	rows, err = s.DB.Query(ctx, `SELECT at, success, error FROM probe_results WHERE probe_id=$1 AND tenant_id=$2 AND at >= $3 AND at < $4 ORDER BY at`, p.ID, p.TenantID, from, to)
	if err != nil {
		return d, err
	}
	defer rows.Close()
	var cur *Incident
	for rows.Next() {
		var at time.Time
		var ok bool
		var msg string
		if err := rows.Scan(&at, &ok, &msg); err != nil {
			return d, err
		}
		at = at.UTC()
		switch {
		case !ok && cur == nil:
			cur = &Incident{Start: at, Checks: 1, Error: msg}
		case !ok:
			cur.Checks++
		case ok && cur != nil:
			end := at
			cur.End = &end
			cur.Duration = end.Sub(cur.Start).Seconds()
			d.Incidents = append(d.Incidents, *cur)
			cur = nil
		}
	}
	if cur != nil {
		end := time.Now().UTC()
		if end.After(to) {
			end = to
		}
		cur.Duration = end.Sub(cur.Start).Seconds()
		d.Incidents = append(d.Incidents, *cur)
	}
	for _, in := range d.Incidents {
		d.Downtime += in.Duration
	}
	// Newest first.
	for i, j := 0, len(d.Incidents)-1; i < j; i, j = i+1, j-1 {
		d.Incidents[i], d.Incidents[j] = d.Incidents[j], d.Incidents[i]
	}
	if len(d.Incidents) > 100 {
		d.Incidents = d.Incidents[:100]
	}
	return d, rows.Err()
}

// Results returns the newest checks of a probe (failures only when asked).
func (s *Store) Results(ctx context.Context, p Probe, from, to time.Time, failuresOnly bool, limit int) ([]Result, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.DB.Query(ctx, `SELECT at, success, duration_ms, coalesce(status_code, 0), error, cert_expiry, ip, location, info
		FROM probe_results WHERE probe_id=$1 AND tenant_id=$2 AND at >= $3 AND at < $4 AND (NOT $5 OR NOT success) ORDER BY at DESC LIMIT $6`,
		p.ID, p.TenantID, from, to, failuresOnly, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Result{}
	for rows.Next() {
		var r Result
		var info []byte
		if err := rows.Scan(&r.At, &r.Success, &r.DurationMs, &r.StatusCode, &r.Error, &r.CertExpiry, &r.IP, &r.Location, &info); err != nil {
			return nil, err
		}
		r.At = r.At.UTC()
		_ = json.Unmarshal(info, &r.Info)
		out = append(out, r)
	}
	return out, rows.Err()
}

// Consecutive returns the current failure streak and the latest result time,
// for probe alerts. ok is false when the probe is gone or never ran.
func (s *Store) Consecutive(ctx context.Context, tenantID, id string) (failures int, last time.Time, ok bool, err error) {
	if !ValidID(id) {
		return 0, time.Time{}, false, nil
	}
	var at *time.Time
	err = s.DB.QueryRow(ctx, `SELECT failures, last_run_at FROM probes WHERE tenant_id=$1 AND id=$2`, tenantID, id).Scan(&failures, &at)
	if err != nil || at == nil {
		if errors.Is(err, pgx.ErrNoRows) {
			err = nil
		}
		return 0, time.Time{}, false, err
	}
	return failures, *at, true, nil
}

// Window returns the uptime percent and p95 latency of the successful
// checks over the last window, for probe alerts.
func (s *Store) Window(ctx context.Context, tenantID, id string, window time.Duration) (checks int, uptime float64, p95 *float64, err error) {
	if !ValidID(id) {
		return 0, 0, nil, nil
	}
	var ok int
	err = s.DB.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE success), percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE success)
		FROM probe_results WHERE tenant_id=$1 AND probe_id=$2 AND at > now() - make_interval(secs => $3)`, tenantID, id, window.Seconds()).Scan(&checks, &ok, &p95)
	if err != nil || checks == 0 {
		return checks, 0, nil, err
	}
	return checks, float64(ok) / float64(checks) * 100, p95, nil
}
