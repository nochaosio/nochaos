package api

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Schema changes (telemetry governance) over the tables the Flink
// schema-drift job writes: schema_attributes is the current learned schema
// of every span operation, metric and log scope (keys, OTLP value types and
// distinct-value estimates, never values) and schema_changes what changed in
// it. The job keeps relearning, so the "baseline" is always the current
// learned schema; acknowledging a change here is the human approval record
// (who accepted it, when) and does not feed back into the job.

// Change kinds the job reports.
var schemaKinds = map[string]bool{
	"attribute_added":      true,
	"attribute_removed":    true,
	"type_changed":         true,
	"semconv_rename":       true,
	"cardinality_jump":     true,
	"deprecated_attribute": true,
	"limit_reached":        true,
}

var schemaSignals = map[string]bool{"traces": true, "metrics": true, "logs": true}

// Change ids are Keys.id(...) in the job: 16 lowercase hex characters.
var schemaChangeID = regexp.MustCompile(`^[0-9a-f]{16}$`)

const (
	schemaDefaultLimit = 200
	schemaMaxLimit     = 1000
	schemaMaxParam     = 256 // longest env/service/subject accepted in a filter
	schemaMaxRows      = 5000
)

type SchemaChange struct {
	ID          string     `json:"id"`
	Environment string     `json:"environment"`
	Service     string     `json:"service"`
	Signal      string     `json:"signal"`
	Subject     string     `json:"subject"`
	Kind        string     `json:"kind"`
	Attribute   string     `json:"attribute"`
	Scope       string     `json:"scope"`
	OldValue    string     `json:"old_value"`
	NewValue    string     `json:"new_value"`
	DetectedAt  time.Time  `json:"detected_at"`
	AckedBy     *string    `json:"acked_by"`
	AckedAt     *time.Time `json:"acked_at"`
}

type schemaKindCount struct {
	Total int64 `json:"total"`
	Open  int64 `json:"open"`
}

type schemaSummary struct {
	Total  int64                      `json:"total"`
	Open   int64                      `json:"open"`
	Acked  int64                      `json:"acked"`
	ByKind map[string]schemaKindCount `json:"by_kind"`
}

type schemaChangesResponse struct {
	Changes  []SchemaChange `json:"changes"`
	Summary  schemaSummary  `json:"summary"`
	Services []string       `json:"services"`
}

// changeFilters are the validated query parameters of GET /api/schema/changes.
type changeFilters struct {
	Env                           []string
	Service, Signal, Kind, Status string
	Limit                         int
}

func parseChangeFilters(q map[string][]string) (changeFilters, error) {
	get := func(k string) string {
		if v := q[k]; len(v) > 0 {
			return v[0]
		}
		return ""
	}
	f := changeFilters{Service: get("service"), Signal: get("signal"), Kind: get("kind"), Status: get("status"), Limit: schemaDefaultLimit}
	if len(f.Service) > schemaMaxParam {
		return f, errors.New("service must be at most 256 characters")
	}
	env, err := envs.Parse(get("env"))
	if err != nil {
		return f, err
	}
	f.Env = env
	if f.Signal != "" && !schemaSignals[f.Signal] {
		return f, errors.New("signal must be one of traces, metrics, logs")
	}
	if f.Kind != "" && !schemaKinds[f.Kind] {
		return f, fmt.Errorf("unknown kind %q", f.Kind)
	}
	switch f.Status {
	case "":
		f.Status = "all"
	case "open", "acked", "all":
	default:
		return f, errors.New("status must be one of open, acked, all")
	}
	if l := get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 {
			return f, errors.New("limit must be a positive integer")
		}
		f.Limit = min(n, schemaMaxLimit)
	}
	return f, nil
}

func (s *Server) schemaChanges(w http.ResponseWriter, r *http.Request, sess Session) {
	f, err := parseChangeFilters(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	since := time.Now().Add(-rng)
	ctx := r.Context()
	rows, err := s.store.DB.Query(ctx, `
		SELECT id, environment, service, signal, subject, kind, attribute, scope, old_value, new_value, detected_at, acked_by, acked_at
		FROM schema_changes
		WHERE tenant_id = $1 AND detected_at >= $2
		  AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND ($4 = '' OR service = $4) AND ($5 = '' OR signal = $5) AND ($6 = '' OR kind = $6)
		  AND ($7 = 'all' OR ($7 = 'open' AND acked_at IS NULL) OR ($7 = 'acked' AND acked_at IS NOT NULL))
		ORDER BY detected_at DESC, id LIMIT $8`,
		sess.TenantID, since, sqlEnvs(f.Env), f.Service, f.Signal, f.Kind, f.Status, f.Limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := schemaChangesResponse{Changes: []SchemaChange{}, Services: []string{}, Summary: schemaSummary{ByKind: map[string]schemaKindCount{}}}
	for rows.Next() {
		var c SchemaChange
		if err := rows.Scan(&c.ID, &c.Environment, &c.Service, &c.Signal, &c.Subject, &c.Kind, &c.Attribute, &c.Scope,
			&c.OldValue, &c.NewValue, &c.DetectedAt, &c.AckedBy, &c.AckedAt); err != nil {
			s.internalError(w, err)
			return
		}
		out.Changes = append(out.Changes, c)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}

	// Summary over the range, environment, service and signal (not kind or
	// status), so the KPIs do not change while filtering the table.
	srows, err := s.store.DB.Query(ctx, `
		SELECT kind, count(*), count(*) FILTER (WHERE acked_at IS NULL)
		FROM schema_changes
		WHERE tenant_id = $1 AND detected_at >= $2 AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND ($4 = '' OR service = $4) AND ($5 = '' OR signal = $5)
		GROUP BY kind`, sess.TenantID, since, sqlEnvs(f.Env), f.Service, f.Signal)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer srows.Close()
	for srows.Next() {
		var kind string
		var c schemaKindCount
		if err := srows.Scan(&kind, &c.Total, &c.Open); err != nil {
			s.internalError(w, err)
			return
		}
		out.Summary.ByKind[kind] = c
		out.Summary.Total += c.Total
		out.Summary.Open += c.Open
	}
	out.Summary.Acked = out.Summary.Total - out.Summary.Open

	// Services with changes in the range, for the filter.
	vrows, err := s.store.DB.Query(ctx, `
		SELECT DISTINCT service FROM schema_changes
		WHERE tenant_id = $1 AND detected_at >= $2 AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND service <> ''
		ORDER BY service LIMIT 500`, sess.TenantID, since, sqlEnvs(f.Env))
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer vrows.Close()
	for vrows.Next() {
		var name string
		if vrows.Scan(&name) == nil {
			out.Services = append(out.Services, name)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

type semconvHint struct {
	Status      string `json:"status"`                // stable, deprecated, or "" for names outside the conventions known here
	Replacement string `json:"replacement,omitempty"` // the stable name to use instead of a deprecated one
}

type SchemaAttribute struct {
	Scope       string      `json:"scope"`
	Attribute   string      `json:"attribute"`
	ValueType   string      `json:"value_type"`
	Cardinality int64       `json:"cardinality_estimate"`
	FirstSeen   time.Time   `json:"first_seen"`
	LastSeen    time.Time   `json:"last_seen"`
	Semconv     semconvHint `json:"semconv"`
}

type SchemaSubject struct {
	Environment string            `json:"environment"`
	Service     string            `json:"service"`
	Signal      string            `json:"signal"`
	Subject     string            `json:"subject"`
	LastSeen    time.Time         `json:"last_seen"`
	Deprecated  int               `json:"deprecated"`
	Attributes  []SchemaAttribute `json:"attributes"`
}

type schemaService struct {
	Service  string `json:"service"`
	Signals  int    `json:"signals"`
	Subjects int64  `json:"subjects"`
}

type schemaAttributesResponse struct {
	Services  []schemaService `json:"services"`
	Subjects  []SchemaSubject `json:"subjects"`
	Truncated bool            `json:"truncated"`
}

// schemaRow is one row of schema_attributes as read for grouping.
type schemaRow struct {
	Environment, Service, Signal, Subject string
	Attr                                  SchemaAttribute
}

// groupSubjects folds attribute rows (ordered by subject) into subjects,
// resource attributes after the record's own, each list by name.
func groupSubjects(rows []schemaRow) []SchemaSubject {
	out := []SchemaSubject{}
	index := map[[4]string]int{}
	for _, r := range rows {
		k := [4]string{r.Environment, r.Service, r.Signal, r.Subject}
		i, ok := index[k]
		if !ok {
			i = len(out)
			index[k] = i
			out = append(out, SchemaSubject{Environment: r.Environment, Service: r.Service, Signal: r.Signal, Subject: r.Subject, Attributes: []SchemaAttribute{}})
		}
		s := &out[i]
		a := r.Attr
		a.Semconv = semconvOf(a.Attribute)
		if a.Semconv.Status == "deprecated" {
			s.Deprecated++
		}
		if a.LastSeen.After(s.LastSeen) {
			s.LastSeen = a.LastSeen
		}
		s.Attributes = append(s.Attributes, a)
	}
	for i := range out {
		attrs := out[i].Attributes
		sort.SliceStable(attrs, func(a, b int) bool {
			if attrs[a].Scope != attrs[b].Scope {
				return attrs[a].Scope == "attribute" // the record's own attributes first
			}
			return attrs[a].Attribute < attrs[b].Attribute
		})
	}
	sort.SliceStable(out, func(a, b int) bool {
		x, y := out[a], out[b]
		if x.Signal != y.Signal {
			return x.Signal > y.Signal // traces, metrics, logs
		}
		if x.Subject != y.Subject {
			return x.Subject < y.Subject
		}
		return x.Environment < y.Environment
	})
	return out
}

func (s *Server) schemaAttributes(w http.ResponseWriter, r *http.Request, sess Session) {
	q := r.URL.Query()
	service, signal, subject := q.Get("service"), q.Get("signal"), q.Get("subject")
	if len(service) > schemaMaxParam || len(subject) > schemaMaxParam {
		writeError(w, http.StatusBadRequest, "service and subject must be at most 256 characters")
		return
	}
	env, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	if signal != "" && !schemaSignals[signal] {
		writeError(w, http.StatusBadRequest, "signal must be one of traces, metrics, logs")
		return
	}
	ctx := r.Context()
	out := schemaAttributesResponse{Services: []schemaService{}, Subjects: []SchemaSubject{}}
	srows, err := s.store.DB.Query(ctx, `
		SELECT service, count(DISTINCT signal), count(DISTINCT (signal, subject))
		FROM schema_attributes WHERE tenant_id = $1 AND (coalesce(cardinality($2::text[]), 0) = 0 OR environment = ANY($2::text[]))
		GROUP BY service ORDER BY service LIMIT 500`, sess.TenantID, sqlEnvs(env))
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer srows.Close()
	for srows.Next() {
		var v schemaService
		if err := srows.Scan(&v.Service, &v.Signals, &v.Subjects); err != nil {
			s.internalError(w, err)
			return
		}
		out.Services = append(out.Services, v)
	}
	if service == "" {
		// The schema is browsed one service at a time; the list above is the picker.
		writeJSON(w, http.StatusOK, out)
		return
	}
	rows, err := s.store.DB.Query(ctx, `
		SELECT environment, service, signal, subject, scope, attribute, value_type, cardinality_estimate, first_seen, last_seen
		FROM schema_attributes
		WHERE tenant_id = $1 AND service = $2 AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND ($4 = '' OR signal = $4) AND ($5 = '' OR subject = $5)
		ORDER BY signal, subject, environment, scope, attribute LIMIT $6`,
		sess.TenantID, service, sqlEnvs(env), signal, subject, schemaMaxRows+1)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	var list []schemaRow
	for rows.Next() {
		var x schemaRow
		if err := rows.Scan(&x.Environment, &x.Service, &x.Signal, &x.Subject, &x.Attr.Scope, &x.Attr.Attribute, &x.Attr.ValueType,
			&x.Attr.Cardinality, &x.Attr.FirstSeen, &x.Attr.LastSeen); err != nil {
			s.internalError(w, err)
			return
		}
		list = append(list, x)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	if len(list) > schemaMaxRows {
		list = list[:schemaMaxRows]
		out.Truncated = true
	}
	out.Subjects = groupSubjects(list)
	writeJSON(w, http.StatusOK, out)
}

// schemaAck records the human approval of a change: who and when. The first
// acknowledgement wins, so repeating the call changes nothing (idempotent).
func (s *Server) schemaAck(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !schemaChangeID.MatchString(id) {
		writeError(w, http.StatusNotFound, "schema change not found")
		return
	}
	var c SchemaChange
	err := s.store.DB.QueryRow(r.Context(), `
		UPDATE schema_changes SET acked_by = coalesce(acked_by, $3), acked_at = coalesce(acked_at, now())
		WHERE tenant_id = $1 AND id = $2
		RETURNING id, environment, service, signal, subject, kind, attribute, scope, old_value, new_value, detected_at, acked_by, acked_at`,
		sess.TenantID, id, sess.Username).
		Scan(&c.ID, &c.Environment, &c.Service, &c.Signal, &c.Subject, &c.Kind, &c.Attribute, &c.Scope,
			&c.OldValue, &c.NewValue, &c.DetectedAt, &c.AckedBy, &c.AckedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "schema change not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}
