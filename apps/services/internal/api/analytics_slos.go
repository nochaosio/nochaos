package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
)

// SLOs (Reliability > SLOs). Flink writes per-minute SLI rollups
// (slo_sli_minute, see SloIndicators in apps/flink-jobs); definitions live in
// the slos table and are evaluated here over those rollups at read time, so
// a new or changed SLO applies at once, to the history already collected.
// Every query is scoped by the session tenant.

const (
	maxSLOsPerTenant = 100
	// sloFlushLag: Flink flushes every 30 s and the exporters batch a few
	// seconds, so the last complete minute is the one that ended this long ago.
	sloFlushLag = 45 * time.Second
	// sloChartPoints bounds the buckets of a detail or preview series.
	sloChartPoints = 360
	// sloQueryTimeout caps the evaluation of one request.
	sloQueryTimeout = 15 * time.Second
)

var (
	sloIDRe          = regexp.MustCompile(`^[0-9a-f]{16}$`)
	sloWindowChoices = map[int]bool{7: true, 14: true, 28: true, 30: true}
)

// SLO is a definition with its status at read time.
type SLO struct {
	ID                 string       `json:"id"`
	Name               string       `json:"name"`
	Description        string       `json:"description"`
	Environment        string       `json:"environment"`
	Service            string       `json:"service"`
	Operation          string       `json:"operation"`
	SLI                string       `json:"sli"`
	LatencyThresholdMS float64      `json:"latency_threshold_ms"`
	Objective          float64      `json:"objective"`
	WindowDays         int          `json:"window_days"`
	Version            int          `json:"version"`
	CreatedBy          string       `json:"created_by"`
	CreatedAt          time.Time    `json:"created_at"`
	UpdatedAt          time.Time    `json:"updated_at"`
	Status             *SLOStatus   `json:"status,omitempty"`
	Spark              [][2]float64 `json:"spark,omitempty"` // burn rate per bucket over the range (list)
	Series             *SLOSeries   `json:"series,omitempty"`
}

// sloBody is what create, update and preview accept. The portal may send
// back what it read, so read-only fields are accepted and ignored.
type sloBody struct {
	Name               string          `json:"name"`
	Description        string          `json:"description"`
	Environment        string          `json:"environment"`
	Service            string          `json:"service"`
	Operation          string          `json:"operation"`
	SLI                string          `json:"sli"`
	LatencyThresholdMS float64         `json:"latency_threshold_ms"`
	Objective          float64         `json:"objective"`
	WindowDays         int             `json:"window_days"`
	ID                 json.RawMessage `json:"id"`
	Version            json.RawMessage `json:"version"`
	CreatedBy          json.RawMessage `json:"created_by"`
	CreatedAt          json.RawMessage `json:"created_at"`
	UpdatedAt          json.RawMessage `json:"updated_at"`
	Status             json.RawMessage `json:"status"`
	Spark              json.RawMessage `json:"spark"`
	Series             json.RawMessage `json:"series"`
}

type sloValidationError struct{ msg string }

func (e sloValidationError) Error() string { return e.msg }

// sloDefinition validates and normalizes a body. With preview, the name is
// not required (the editor previews while the form is being filled).
func sloDefinition(b sloBody, preview bool) (SLO, error) {
	d := SLO{
		Name: strings.TrimSpace(b.Name), Description: strings.TrimSpace(b.Description),
		Environment: strings.TrimSpace(b.Environment), Service: strings.TrimSpace(b.Service), Operation: strings.TrimSpace(b.Operation),
		SLI: b.SLI, LatencyThresholdMS: b.LatencyThresholdMS, Objective: b.Objective, WindowDays: b.WindowDays,
	}
	bad := func(format string, a ...any) (SLO, error) {
		return SLO{}, sloValidationError{fmt.Sprintf(format, a...)}
	}
	if !preview && (d.Name == "" || len(d.Name) > 100 || !printable(d.Name)) {
		return bad("name is required (at most 100 characters, no control characters)")
	}
	if len(d.Description) > 500 || !printable(strings.ReplaceAll(d.Description, "\n", " ")) {
		return bad("description is at most 500 characters")
	}
	if d.Environment == "" || len(d.Environment) > 64 {
		return bad("environment is required")
	}
	if d.Service == "" || len(d.Service) > 128 || !printable(d.Service) {
		return bad("service is required (at most 128 characters)")
	}
	if d.Operation == "" {
		d.Operation = "*"
	}
	if len(d.Operation) > 128 || !printable(d.Operation) {
		return bad("operation is at most 128 characters")
	}
	switch d.SLI {
	case "availability":
		d.LatencyThresholdMS = 0
	case "latency":
		if !isLatencyBound(d.LatencyThresholdMS) {
			return bad("latency_threshold_ms must be one of the histogram bounds %v", latencyBoundsMS)
		}
	default:
		return bad("sli must be availability or latency")
	}
	if math.IsNaN(d.Objective) || d.Objective <= 0.5 || d.Objective >= 1 {
		return bad("objective must be between 0.5 and 1 (for example 0.999)")
	}
	// Six decimals are plenty (99.9999%); more only hides rounding.
	d.Objective = math.Round(d.Objective*1e6) / 1e6
	if d.Objective >= 1 {
		return bad("objective must be below 1")
	}
	if !sloWindowChoices[d.WindowDays] {
		return bad("window_days must be 7, 14, 28 or 30")
	}
	return d, nil
}

func printable(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

func isLatencyBound(ms float64) bool {
	for _, b := range latencyBoundsMS {
		if b == ms {
			return true
		}
	}
	return false
}

// latencyBucketCount is how many histogram buckets are "good" for a latency
// threshold (1-based slice end in SQL); 0 for availability.
func latencyBucketCount(d SLO) int {
	if d.SLI != "latency" {
		return 0
	}
	for i, b := range latencyBoundsMS {
		if b == d.LatencyThresholdMS {
			return i + 1
		}
	}
	return 0
}

// sloWindowEnd is the end of the last complete minute.
func sloWindowEnd(now time.Time) time.Time {
	return now.Add(-sloFlushLag).Truncate(time.Minute).UTC()
}

// sloBadSQL is the bad events of a slo_sli_minute row m for SLO s: errors
// for availability; for latency, the requests above the threshold (total
// minus the histogram buckets up to it). bounds is the parameter holding
// latencyBoundsMS.
func sloBadSQL(bounds string) string {
	return `CASE WHEN s.sli = 'latency'
		THEN greatest(0, m.total - coalesce((SELECT sum(v) FROM unnest(m.hist[1:coalesce(array_position(` + bounds + `::float8[], s.latency_threshold_ms), 0)]) v), 0))
		ELSE m.errors END`
}

// sloWindowsSQL aggregates, for SLO s, the totals and bad events of every
// burn-rate window and of the SLO window ending at end, plus the first and
// last minute with data. One index range scan per SLO (the primary key).
func sloWindowsSQL(end, bounds string) string {
	var cols []string
	for _, w := range sloWindows {
		f := fmt.Sprintf(`FILTER (WHERE x.minute >= %s::timestamptz - make_interval(secs => %d))`, end, int(w.D.Seconds()))
		cols = append(cols, `coalesce(sum(x.total) `+f+`, 0)::bigint`, `coalesce(sum(x.bad) `+f+`, 0)::bigint`)
	}
	cols = append(cols, `coalesce(sum(x.total), 0)::bigint`, `coalesce(sum(x.bad), 0)::bigint`, `min(x.minute)`, `max(x.minute)`)
	return `LEFT JOIN LATERAL (
		SELECT ` + strings.Join(cols, ", ") + `
		FROM (
			SELECT m.minute, m.total, ` + sloBadSQL(bounds) + ` AS bad
			FROM slo_sli_minute m
			WHERE m.tenant_id = s.tenant_id AND m.environment = s.environment AND m.service = s.service AND m.operation = s.operation
			  AND m.minute >= ` + end + `::timestamptz - make_interval(days => s.window_days) AND m.minute < ` + end + `::timestamptz
		) x
	) w ON true`
}

// windowsDest are the scan targets of the sloWindowsSQL columns.
func windowsDest(in *sloInput, counts []int64) []any {
	dest := make([]any, 0, len(counts)+2)
	for i := range counts {
		dest = append(dest, &counts[i])
	}
	return append(dest, &in.DataSince, &in.LastData)
}

func windowsInput(d SLO, end time.Time, counts []int64, in sloInput) sloInput {
	in.Objective, in.WindowDays, in.WindowEnd = d.Objective, d.WindowDays, end
	in.Windows = map[string]sloCounts{}
	for i, w := range sloWindows {
		in.Windows[w.Key] = sloCounts{counts[2*i], counts[2*i+1]}
	}
	n := len(sloWindows)
	in.Windows[sloWindowKey] = sloCounts{counts[2*n], counts[2*n+1]}
	return in
}

const sloColumns = `s.id, s.name, s.description, s.environment, s.service, s.operation, s.sli, s.latency_threshold_ms,
	s.objective, s.window_days, s.version, s.created_by, s.created_at, s.updated_at`

func sloDest(d *SLO) []any {
	return []any{&d.ID, &d.Name, &d.Description, &d.Environment, &d.Service, &d.Operation, &d.SLI, &d.LatencyThresholdMS,
		&d.Objective, &d.WindowDays, &d.Version, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt}
}

// listSLOs returns the tenant's SLOs with their status at end.
func (s *Server) listSLOs(ctx context.Context, tenant string, env []string, service string, end time.Time) ([]SLO, error) {
	rows, err := s.store.DB.Query(ctx, `
		SELECT `+sloColumns+`, w.*
		FROM slos s `+sloWindowsSQL("$2", "$3")+`
		WHERE s.tenant_id = $1 AND (coalesce(cardinality($4::text[]), 0) = 0 OR s.environment = ANY($4::text[])) AND ($5 = '' OR s.service = $5)
		ORDER BY s.name LIMIT $6`, tenant, end, latencyBoundsMS, sqlEnvs(env), service, maxSLOsPerTenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SLO{}
	for rows.Next() {
		var d SLO
		var in sloInput
		counts := make([]int64, 2*len(sloWindows)+2)
		if err := rows.Scan(append(sloDest(&d), windowsDest(&in, counts)...)...); err != nil {
			return nil, err
		}
		st := evaluateSLO(windowsInput(d, end, counts, in))
		d.Status = &st
		out = append(out, d)
	}
	return out, rows.Err()
}

// sloSource is one definition as a one-row relation s (for preview and the
// series), parameters $1..$7; $8 is the histogram bounds.
const sloSource = `(SELECT $1::text AS tenant_id, $2::text AS environment, $3::text AS service, $4::text AS operation,
	$5::text AS sli, $6::float8 AS latency_threshold_ms, $7::int AS window_days) s`

func sloSourceArgs(tenant string, d SLO) []any {
	return []any{tenant, d.Environment, d.Service, d.Operation, d.SLI, d.LatencyThresholdMS, d.WindowDays, latencyBoundsMS}
}

// evaluateDefinition computes the status of one (maybe unsaved) definition.
func (s *Server) evaluateDefinition(ctx context.Context, tenant string, d SLO, end time.Time) (SLOStatus, error) {
	var in sloInput
	counts := make([]int64, 2*len(sloWindows)+2)
	err := s.store.DB.QueryRow(ctx, `SELECT w.* FROM `+sloSource+` `+sloWindowsSQL("$9", "$8"),
		append(sloSourceArgs(tenant, d), end)...).Scan(windowsDest(&in, counts)...)
	if err != nil {
		return SLOStatus{}, err
	}
	return evaluateSLO(windowsInput(d, end, counts, in)), nil
}

// bucketCounts sums the definition's events in n buckets of step from start.
func (s *Server) bucketCounts(ctx context.Context, tenant string, d SLO, start time.Time, step time.Duration, n int) ([]sloCounts, error) {
	out := make([]sloCounts, n)
	rows, err := s.store.DB.Query(ctx, `
		SELECT floor(extract(epoch FROM (m.minute - $9::timestamptz)) / $11)::bigint AS b, sum(m.total)::bigint, sum(`+sloBadSQL("$8")+`)::bigint
		FROM `+sloSource+`
		JOIN slo_sli_minute m ON m.tenant_id = s.tenant_id AND m.environment = s.environment AND m.service = s.service AND m.operation = s.operation
		WHERE m.minute >= $9 AND m.minute < $10
		GROUP BY b`, append(sloSourceArgs(tenant, d), start, start.Add(time.Duration(n)*step), step.Seconds())...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var b int64
		var c sloCounts
		if err := rows.Scan(&b, &c.Total, &c.Bad); err != nil {
			return nil, err
		}
		if b >= 0 && b < int64(n) {
			out[b] = c
		}
	}
	return out, rows.Err()
}

// seriesFor builds the detail charts of a definition over rng ending at end.
func (s *Server) seriesFor(ctx context.Context, tenant string, d SLO, end time.Time, rng time.Duration) (SLOSeries, error) {
	step := sloStep(rng, sloChartPoints)
	chartEnd := end.Truncate(step)
	n := int((rng + step - 1) / step)
	start := chartEnd.Add(-time.Duration(n) * step)
	window := time.Duration(d.WindowDays) * 24 * time.Hour
	in := sloSeriesInput{Objective: d.Objective, Start: start, Step: step}
	var err error
	if in.Buckets, err = s.bucketCounts(ctx, tenant, d, start, step, n); err != nil {
		return SLOSeries{}, err
	}
	base, err := s.bucketCounts(ctx, tenant, d, start.Add(-window), window, 1)
	if err != nil {
		return SLOSeries{}, err
	}
	in.WindowBase = base[0]
	if in.WindowOut, err = s.bucketCounts(ctx, tenant, d, start.Add(-window), step, n); err != nil {
		return SLOSeries{}, err
	}
	if step <= time.Hour && time.Hour%step == 0 {
		hb, err := s.bucketCounts(ctx, tenant, d, start.Add(-time.Hour), time.Hour, 1)
		if err != nil {
			return SLOSeries{}, err
		}
		in.BurnBase = hb[0]
		if in.BurnOut, err = s.bucketCounts(ctx, tenant, d, start.Add(-time.Hour), step, n); err != nil {
			return SLOSeries{}, err
		}
	}
	return buildSLOSeries(in), nil
}

// sparks adds the burn rate per bucket over the range to each listed SLO.
func (s *Server) sparks(ctx context.Context, tenant string, list []SLO, end time.Time, rng time.Duration) error {
	if len(list) == 0 {
		return nil
	}
	step := rng / 30
	if step < time.Minute {
		step = time.Minute
	}
	start := end.Add(-rng)
	index := map[string]int{}
	ids := make([]string, len(list))
	for i, d := range list {
		index[d.ID] = i
		ids[i] = d.ID
		list[i].Spark = [][2]float64{}
	}
	rows, err := s.store.DB.Query(ctx, `
		SELECT s.id, floor(extract(epoch FROM (m.minute - $2::timestamptz)) / $4)::bigint AS b, sum(m.total)::bigint, sum(`+sloBadSQL("$5")+`)::bigint
		FROM slos s
		JOIN slo_sli_minute m ON m.tenant_id = s.tenant_id AND m.environment = s.environment AND m.service = s.service AND m.operation = s.operation
		WHERE s.tenant_id = $1 AND s.id = ANY($6) AND m.minute >= $2 AND m.minute < $3
		GROUP BY s.id, b ORDER BY b`, tenant, start, end, step.Seconds(), latencyBoundsMS, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var b int64
		var c sloCounts
		if err := rows.Scan(&id, &b, &c.Total, &c.Bad); err != nil {
			return err
		}
		if i, ok := index[id]; ok {
			t := float64(start.Add(time.Duration(b+1) * step).Unix())
			list[i].Spark = append(list[i].Spark, [2]float64{t, round6(burnRate(c, list[i].Objective))})
		}
	}
	return rows.Err()
}

// getSLO loads one definition of the tenant; pgx.ErrNoRows when absent.
func (s *Server) getSLO(ctx context.Context, tenant, id string) (SLO, error) {
	var d SLO
	if !sloIDRe.MatchString(id) {
		return d, pgx.ErrNoRows
	}
	err := s.store.DB.QueryRow(ctx, `SELECT `+sloColumns+` FROM slos s WHERE s.tenant_id = $1 AND s.id = $2`, tenant, id).Scan(sloDest(&d)...)
	return d, err
}

func (s *Server) sloError(w http.ResponseWriter, err error) {
	var v sloValidationError
	var pg *pgconn.PgError
	switch {
	case errors.As(err, &v):
		writeError(w, http.StatusBadRequest, v.msg)
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "SLO not found")
	case errors.As(err, &pg) && pg.Code == "23505":
		writeError(w, http.StatusConflict, "an SLO with this name already exists")
	case errors.Is(err, errSLOLimit):
		writeError(w, http.StatusConflict, err.Error())
	default:
		s.internalError(w, err)
	}
}

var errSLOLimit = fmt.Errorf("at most %d SLOs per account", maxSLOsPerTenant)

// readSLO decodes and validates a body; tenant and id never come from it.
func (s *Server) readSLO(ctx context.Context, r *http.Request, tenant string, preview bool) (SLO, error) {
	var b sloBody
	if err := readJSON(r, &b); err != nil {
		return SLO{}, sloValidationError{"invalid JSON body"}
	}
	d, err := sloDefinition(b, preview)
	if err != nil || preview {
		return d, err
	}
	var ok bool
	if err := s.store.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM environments WHERE tenant_id = $1 AND name = $2)`, tenant, d.Environment).Scan(&ok); err != nil {
		return SLO{}, err
	}
	if !ok {
		return SLO{}, sloValidationError{"unknown environment " + d.Environment}
	}
	return d, nil
}

func (s *Server) slosList(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), sloQueryTimeout)
	defer cancel()
	q := r.URL.Query()
	end := sloWindowEnd(time.Now())
	list, err := s.listSLOs(ctx, sess.TenantID, envList, q.Get("service"), end)
	if err == nil {
		err = s.sparks(ctx, sess.TenantID, list, end, rng)
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) sloGet(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), sloQueryTimeout)
	defer cancel()
	d, err := s.getSLO(ctx, sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.sloError(w, err)
		return
	}
	if err := s.withEvaluation(ctx, sess.TenantID, &d, rng); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

// withEvaluation fills status and series.
func (s *Server) withEvaluation(ctx context.Context, tenant string, d *SLO, rng time.Duration) error {
	end := sloWindowEnd(time.Now())
	st, err := s.evaluateDefinition(ctx, tenant, *d, end)
	if err != nil {
		return err
	}
	series, err := s.seriesFor(ctx, tenant, *d, end, rng)
	if err != nil {
		return err
	}
	d.Status, d.Series = &st, &series
	return nil
}

// sloPreview evaluates an unsaved definition: read-only, so a viewer may use
// it.
func (s *Server) sloPreview(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), sloQueryTimeout)
	defer cancel()
	d, err := s.readSLO(ctx, r, sess.TenantID, true)
	if err != nil {
		s.sloError(w, err)
		return
	}
	if err := s.withEvaluation(ctx, sess.TenantID, &d, rng); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (s *Server) sloCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	d, err := s.readSLO(r.Context(), r, sess.TenantID, false)
	if err == nil {
		d.ID = randomHex(8)
		err = s.store.DB.QueryRow(r.Context(), `
			INSERT INTO slos (id, tenant_id, name, description, environment, service, operation, sli, latency_threshold_ms, objective, window_days, created_by)
			SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
			WHERE (SELECT count(*) FROM slos WHERE tenant_id = $2) < $13
			RETURNING version, created_by, created_at, updated_at`,
			d.ID, sess.TenantID, d.Name, d.Description, d.Environment, d.Service, d.Operation, d.SLI, d.LatencyThresholdMS, d.Objective, d.WindowDays,
			sess.Username, maxSLOsPerTenant).Scan(&d.Version, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			err = errSLOLimit
		}
	}
	if err != nil {
		s.sloError(w, err)
		return
	}
	s.log.Info("slo created", "tenant", sess.TenantID, "slo", d.ID)
	writeJSON(w, http.StatusCreated, d)
}

func (s *Server) sloUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !sloIDRe.MatchString(id) {
		s.sloError(w, pgx.ErrNoRows)
		return
	}
	d, err := s.readSLO(r.Context(), r, sess.TenantID, false)
	if err == nil {
		d.ID = id
		// Every update is a new version of the definition (the history it is
		// evaluated over does not change: the SLI rollups are shared).
		err = s.store.DB.QueryRow(r.Context(), `
			UPDATE slos SET name = $3, description = $4, environment = $5, service = $6, operation = $7, sli = $8,
			       latency_threshold_ms = $9, objective = $10, window_days = $11, version = version + 1, updated_at = now()
			WHERE tenant_id = $1 AND id = $2
			RETURNING version, created_by, created_at, updated_at`,
			sess.TenantID, id, d.Name, d.Description, d.Environment, d.Service, d.Operation, d.SLI, d.LatencyThresholdMS, d.Objective, d.WindowDays).
			Scan(&d.Version, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt)
	}
	if err != nil {
		s.sloError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (s *Server) sloDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !sloIDRe.MatchString(id) {
		s.sloError(w, pgx.ErrNoRows)
		return
	}
	// The SLO and the alert rules that watch it go together (QA 2026-11:
	// orphaned slo rules stayed in "no data" forever).
	var removed []alerts.RuleRef
	err := pgx.BeginFunc(r.Context(), s.store.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(r.Context(), `DELETE FROM slos WHERE tenant_id = $1 AND id = $2`, sess.TenantID, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return pgx.ErrNoRows
		}
		removed, err = s.deleteWatchingRules(r, sess, tx, alerts.KindSLO, id, "slo.delete")
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		s.sloError(w, err)
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.log.Info("slo deleted", "tenant", sess.TenantID, "slo", id, "alert_rules", len(removed))
	w.Header().Set("X-Alert-Rules-Deleted", strconv.Itoa(len(removed)))
	w.WriteHeader(http.StatusNoContent)
}
