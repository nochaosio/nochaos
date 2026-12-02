package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Log patterns: streaming Drain templates the Flink log-patterns job keeps per
// tenant, environment and service (log_patterns, log_pattern_minutes,
// log_pattern_events). Templates and examples are masked by the job.

const (
	logPatternsDefaultLimit = 100
	logPatternsMaxLimit     = 500
	logPatternsMaxQuery     = 200
)

var (
	logPatternSeverities = map[string]bool{"error": true, "warn": true, "info": true, "debug": true, "unset": true}
	// ORDER BY clauses by sort key; constants, never built from input.
	logPatternOrders = map[string]string{
		"count": "cnt DESC, id",
		"bytes": "b DESC, cnt DESC, id",
		"new":   "is_new DESC, first_seen DESC, cnt DESC, id",
		"surge": "surging DESC, cnt DESC, id",
	}
	logPatternIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)
)

type logPatternQuery struct {
	Env                        []string
	Service, Severity, Q, Sort string
	Limit                      int
}

// parseLogPatternQuery validates the list filters.
func parseLogPatternQuery(v url.Values) (logPatternQuery, error) {
	q := logPatternQuery{Service: v.Get("service"), Severity: v.Get("severity"), Q: v.Get("q"), Sort: v.Get("sort"), Limit: logPatternsDefaultLimit}
	if len(q.Service) > 128 {
		return q, errors.New("service is too long")
	}
	env, err := envs.Parse(v.Get("env"))
	if err != nil {
		return q, err
	}
	q.Env = env
	if len(q.Q) > logPatternsMaxQuery {
		return q, fmt.Errorf("q must be at most %d characters", logPatternsMaxQuery)
	}
	if q.Severity != "" && !logPatternSeverities[q.Severity] {
		return q, errors.New("severity must be one of error, warn, info, debug, unset")
	}
	if q.Sort == "" {
		q.Sort = "count"
	}
	if _, ok := logPatternOrders[q.Sort]; !ok {
		return q, errors.New("sort must be one of count, bytes, new, surge")
	}
	if l := v.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 {
			return q, errors.New("limit must be a positive integer")
		}
		q.Limit = min(n, logPatternsMaxLimit)
	}
	return q, nil
}

// logPatternSparkBucket is the sparkline bucket for a range: about 30 points, at least a minute.
func logPatternSparkBucket(rng time.Duration) int64 {
	return max(int64(rng.Seconds())/30, 60)
}

// logPatternSeriesBucket is the detail chart bucket: about 360 points, at least a minute.
func logPatternSeriesBucket(rng time.Duration) int64 {
	return max(int64(rng.Seconds())/360, 60)
}

type LogPattern struct {
	ID          string       `json:"id"`
	Environment string       `json:"environment"`
	Service     string       `json:"service"`
	Template    string       `json:"template"`
	Severity    string       `json:"severity"`
	Example     string       `json:"example"`
	MaxLines    int          `json:"max_lines"`
	FirstSeen   time.Time    `json:"first_seen"`
	LastSeen    time.Time    `json:"last_seen"`
	Total       int64        `json:"total"`
	TotalBytes  int64        `json:"total_bytes"`
	Count       int64        `json:"count"`
	Bytes       int64        `json:"bytes"`
	Share       float64      `json:"share"`
	IsNew       bool         `json:"is_new"`
	NewUntil    *time.Time   `json:"new_until"`
	Surging     bool         `json:"surging"`
	Spark       [][2]float64 `json:"spark,omitempty"`
}

type LogPatternSummary struct {
	Patterns int64 `json:"patterns"`
	Logs     int64 `json:"logs"`
	Bytes    int64 `json:"bytes"`
	New      int64 `json:"new"`
	Surging  int64 `json:"surging"`
	Services int64 `json:"services"`
}

// logPatternsCTE selects the tenant's patterns with logs in the range and
// their in-range counts. $1 tenant, $2 since, $3 env list (text[]), $4 service,
// $5 severity, $6 search text.
// logPatternTotalsSQL is a pattern's all-time lines and bytes: the job's
// running totals, never less than the per-minute rows still stored (the
// source of truth for any range). Like error groups (errorTotalSQL), the job
// writes absolute totals from state, which restart from zero after a state
// loss: the list showed total 2749 with 5145 lines in the last hour.
func logPatternTotalsSQL(p string) string {
	sub := func(col string) string {
		return `(SELECT coalesce(sum(m.` + col + `), 0) FROM log_pattern_minutes m WHERE m.tenant_id = ` + p + `.tenant_id AND m.id = ` + p + `.id)`
	}
	return `GREATEST(` + p + `.total, ` + sub("count") + `) AS total, GREATEST(` + p + `.bytes, ` + sub("bytes") + `) AS total_bytes`
}

var logPatternsCTE = `
	WITH agg AS (
		SELECT id, sum(count) AS cnt, sum(bytes) AS b
		FROM log_pattern_minutes WHERE tenant_id = $1 AND minute >= $2 GROUP BY id
	), filtered AS (
		SELECT p.id, p.environment, p.service, p.template, p.severity, p.example, p.max_lines, p.first_seen, p.last_seen,
		       ` + logPatternTotalsSQL("p") + `, p.is_new_until, a.cnt, a.b,
		       coalesce(p.is_new_until > now(), false) AS is_new,
		       EXISTS (SELECT 1 FROM log_pattern_events e
		               WHERE e.tenant_id = p.tenant_id AND e.id = p.id AND e.kind = 'surge' AND e.at >= $2) AS surging
		FROM log_patterns p JOIN agg a ON a.id = p.id
		WHERE p.tenant_id = $1 AND (coalesce(cardinality($3::text[]), 0) = 0 OR p.environment = ANY($3::text[])) AND ($4 = '' OR p.service = $4)
		  AND ($5 = '' OR p.severity = $5)
		  AND ($6 = '' OR strpos(lower(p.template), lower($6)) > 0 OR strpos(lower(p.service), lower($6)) > 0)
	)`

func (s *Server) logPatternsList(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, err := parseLogPatternQuery(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	since := time.Now().Add(-rng)
	args := []any{sess.TenantID, since, sqlEnvs(f.Env), f.Service, f.Severity, f.Q}

	var sum LogPatternSummary
	if err := s.store.DB.QueryRow(r.Context(), logPatternsCTE+`
		SELECT count(*), coalesce(sum(cnt), 0)::bigint, coalesce(sum(b), 0)::bigint,
		       count(*) FILTER (WHERE is_new), count(*) FILTER (WHERE surging), count(DISTINCT (environment, service))
		FROM filtered`, args...).Scan(&sum.Patterns, &sum.Logs, &sum.Bytes, &sum.New, &sum.Surging, &sum.Services); err != nil {
		s.internalError(w, err)
		return
	}

	rows, err := s.store.DB.Query(r.Context(), logPatternsCTE+`
		SELECT id, environment, service, template, severity, example, max_lines, first_seen, last_seen, total, total_bytes,
		       is_new_until, cnt::bigint, b::bigint, is_new, surging
		FROM filtered ORDER BY `+logPatternOrders[f.Sort]+` LIMIT `+strconv.Itoa(f.Limit), args...)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []LogPattern{}
	index := map[string]int{}
	for rows.Next() {
		var p LogPattern
		if err := rows.Scan(&p.ID, &p.Environment, &p.Service, &p.Template, &p.Severity, &p.Example, &p.MaxLines, &p.FirstSeen, &p.LastSeen,
			&p.Total, &p.TotalBytes, &p.NewUntil, &p.Count, &p.Bytes, &p.IsNew, &p.Surging); err != nil {
			s.internalError(w, err)
			return
		}
		if sum.Logs > 0 {
			p.Share = float64(p.Count) / float64(sum.Logs)
		}
		p.Spark = [][2]float64{}
		index[p.ID] = len(out)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	if len(out) > 0 {
		ids := make([]string, 0, len(out))
		for _, p := range out {
			ids = append(ids, p.ID)
		}
		bucket := logPatternSparkBucket(rng)
		srows, err := s.store.DB.Query(r.Context(), `
			SELECT id, (extract(epoch FROM minute)::bigint / $4) * $4 AS t, sum(count)::bigint
			FROM log_pattern_minutes WHERE tenant_id = $1 AND minute >= $2 AND id = ANY($3)
			GROUP BY id, t ORDER BY t`, sess.TenantID, since, ids, bucket)
		if err != nil {
			s.internalError(w, err)
			return
		}
		defer srows.Close()
		for srows.Next() {
			var id string
			var t, n int64
			if err := srows.Scan(&id, &t, &n); err != nil {
				s.internalError(w, err)
				return
			}
			if i, ok := index[id]; ok {
				out[i].Spark = append(out[i].Spark, [2]float64{float64(t), float64(n)})
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"summary": sum, "patterns": out})
}

type LogPatternEvent struct {
	Kind   string          `json:"kind"`
	At     time.Time       `json:"at"`
	Detail json.RawMessage `json:"detail"`
}

type LogPatternDetail struct {
	LogPattern
	ServiceCount int64             `json:"service_count"`
	Bucket       int64             `json:"bucket"`
	Series       [][3]float64      `json:"series"` // [t, count, bytes]
	Events       []LogPatternEvent `json:"events"`
}

func (s *Server) logPatternGet(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !logPatternIDRe.MatchString(id) {
		writeError(w, http.StatusNotFound, "log pattern not found")
		return
	}
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	since := time.Now().Add(-rng)
	var d LogPatternDetail
	err = s.store.DB.QueryRow(r.Context(), `
		SELECT p.id, p.environment, p.service, p.template, p.severity, p.example, p.max_lines, p.first_seen, p.last_seen,
		       `+logPatternTotalsSQL("p")+`, p.is_new_until, coalesce(p.is_new_until > now(), false)
		FROM log_patterns p WHERE p.tenant_id = $1 AND p.id = $2`, sess.TenantID, id).
		Scan(&d.ID, &d.Environment, &d.Service, &d.Template, &d.Severity, &d.Example, &d.MaxLines, &d.FirstSeen, &d.LastSeen,
			&d.Total, &d.TotalBytes, &d.NewUntil, &d.IsNew)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "log pattern not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}

	d.Bucket = logPatternSeriesBucket(rng)
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT (extract(epoch FROM minute)::bigint / $4) * $4 AS t, sum(count)::bigint, sum(bytes)::bigint
		FROM log_pattern_minutes WHERE tenant_id = $1 AND id = $2 AND minute >= $3
		GROUP BY t ORDER BY t`, sess.TenantID, id, since, d.Bucket)
	if err != nil {
		s.internalError(w, err)
		return
	}
	d.Series = [][3]float64{}
	for rows.Next() {
		var t, n, b int64
		if err := rows.Scan(&t, &n, &b); err != nil {
			rows.Close()
			s.internalError(w, err)
			return
		}
		d.Series = append(d.Series, [3]float64{float64(t), float64(n), float64(b)})
		d.Count += n
		d.Bytes += b
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}

	// The share is against every pattern of the same service in the range.
	if err := s.store.DB.QueryRow(r.Context(), `
		SELECT coalesce(sum(m.count), 0)::bigint FROM log_pattern_minutes m
		JOIN log_patterns p ON p.tenant_id = m.tenant_id AND p.id = m.id
		WHERE m.tenant_id = $1 AND m.minute >= $2 AND p.environment = $3 AND p.service = $4`,
		sess.TenantID, since, d.Environment, d.Service).Scan(&d.ServiceCount); err != nil {
		s.internalError(w, err)
		return
	}
	if d.ServiceCount > 0 {
		d.Share = float64(d.Count) / float64(d.ServiceCount)
	}

	erows, err := s.store.DB.Query(r.Context(), `
		SELECT kind, at, detail FROM log_pattern_events
		WHERE tenant_id = $1 AND id = $2 AND at >= $3 ORDER BY at DESC LIMIT 200`, sess.TenantID, id, since)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer erows.Close()
	d.Events = []LogPatternEvent{}
	for erows.Next() {
		var e LogPatternEvent
		var detail []byte
		if err := erows.Scan(&e.Kind, &e.At, &detail); err != nil {
			s.internalError(w, err)
			return
		}
		e.Detail = json.RawMessage(detail)
		if e.Kind == "surge" {
			d.Surging = true
		}
		d.Events = append(d.Events, e)
	}
	if err := erows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}
