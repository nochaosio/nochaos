package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Failure patterns (APM -> Failure patterns): retry storms, circuit breakers
// and cascades that the Flink trace-analytics job finds in the spans
// (FailurePatterns), one row per episode in failure_patterns.

// Kinds of failure pattern, as stored by the Flink job.
var patternKinds = map[string]bool{"retry_storm": true, "circuit_breaker": true, "cascade": true}

// patternStaleAfter: an episode still "active" without any update for this
// long means the stream job stopped updating it (it resolves episodes after
// three quiet minutes); the API flags it instead of claiming it is ongoing.
const patternStaleAfter = 10 * time.Minute

const patternListLimit = 200

var patternIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

type FailurePattern struct {
	ID           string          `json:"id"`
	Environment  string          `json:"environment"`
	Kind         string          `json:"kind"`
	Caller       string          `json:"caller"`
	Callee       string          `json:"callee"`
	Operation    string          `json:"operation"`
	StartedAt    time.Time       `json:"started_at"`
	LastSeen     time.Time       `json:"last_seen"`
	EndedAt      *time.Time      `json:"ended_at"`
	Status       string          `json:"status"`
	Stale        bool            `json:"stale"`
	Confidence   string          `json:"confidence"`
	Severity     string          `json:"severity"`
	Summary      string          `json:"summary"`
	DurationS    float64         `json:"duration_s"`
	Chain        []string        `json:"chain"`
	SampleTraces []string        `json:"sample_traces"`
	Evidence     json.RawMessage `json:"evidence,omitempty"`
}

type FailurePatternList struct {
	Patterns  []FailurePattern `json:"patterns"`
	Counts    map[string]int   `json:"counts"`
	Active    int              `json:"active"`
	Total     int              `json:"total"`
	Truncated bool             `json:"truncated"`
}

type patternFilter struct {
	env                   []string
	kind, status, service string
}

// parsePatternFilter validates the list filters (enums and bounded strings).
func parsePatternFilter(q url.Values) (patternFilter, error) {
	f := patternFilter{kind: q.Get("kind"), status: q.Get("status"), service: q.Get("service")}
	env, err := envs.Parse(q.Get("env"))
	if err != nil {
		return f, err
	}
	f.env = env
	if f.kind != "" && !patternKinds[f.kind] {
		return f, fmt.Errorf("kind must be one of retry_storm, circuit_breaker, cascade")
	}
	if f.status != "" && f.status != "active" && f.status != "resolved" {
		return f, fmt.Errorf("status must be active or resolved")
	}
	if len(f.service) > 256 {
		return f, fmt.Errorf("service is too long")
	}
	return f, nil
}

// finish fills the fields derived from the row: duration, staleness, empty slices.
func (p *FailurePattern) finish(now time.Time) {
	end := p.LastSeen
	if p.EndedAt != nil {
		end = *p.EndedAt
	}
	if d := end.Sub(p.StartedAt).Seconds(); d > 0 {
		p.DurationS = d
	}
	p.Stale = p.Status == "active" && now.Sub(p.LastSeen) > patternStaleAfter
	if p.Chain == nil {
		p.Chain = []string{}
	}
	if p.SampleTraces == nil {
		p.SampleTraces = []string{}
	}
}

// patternWhere is shared by the list and the counts: tenant first, then an
// episode overlapping the range, then the optional filters ($3..$5; kind is
// $6 in the list only). The service matches the caller, the callee or any
// service of a cascade chain.
const patternWhere = `tenant_id = $1 AND coalesce(ended_at, last_seen) >= $2
	AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND ($4 = '' OR status = $4)
	AND ($5 = '' OR caller = $5 OR callee = $5 OR evidence->'hops' @> jsonb_build_array(jsonb_build_object('service', $5::text)))`

const patternChain = `coalesce(ARRAY(SELECT h->>'service' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(evidence->'hops') = 'array'
	THEN evidence->'hops' ELSE '[]'::jsonb END) h), '{}')`

func (s *Server) failurePatternsList(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, err := parsePatternFilter(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	now := time.Now()
	since := now.Add(-rng)
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT id, environment, kind, caller, callee, operation, started_at, last_seen, ended_at, status, confidence, severity,
		       summary, sample_traces, `+patternChain+`
		FROM failure_patterns WHERE `+patternWhere+` AND ($6 = '' OR kind = $6)
		ORDER BY started_at DESC, id LIMIT $7`, sess.TenantID, since, sqlEnvs(f.env), f.status, f.service, f.kind, patternListLimit+1)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := FailurePatternList{Patterns: []FailurePattern{}, Counts: map[string]int{"retry_storm": 0, "circuit_breaker": 0, "cascade": 0}}
	for rows.Next() {
		var p FailurePattern
		if err := rows.Scan(&p.ID, &p.Environment, &p.Kind, &p.Caller, &p.Callee, &p.Operation, &p.StartedAt, &p.LastSeen, &p.EndedAt,
			&p.Status, &p.Confidence, &p.Severity, &p.Summary, &p.SampleTraces, &p.Chain); err != nil {
			s.internalError(w, err)
			return
		}
		p.finish(now)
		out.Patterns = append(out.Patterns, p)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	if len(out.Patterns) > patternListLimit {
		out.Patterns = out.Patterns[:patternListLimit]
		out.Truncated = true
	}
	// Counts per kind over the same filters, whatever kind is selected (the KPI row and the kind tabs).
	crows, err := s.store.DB.Query(r.Context(), `
		SELECT kind, count(*), count(*) FILTER (WHERE status = 'active' AND last_seen >= $6)
		FROM failure_patterns WHERE `+patternWhere+` GROUP BY kind`,
		sess.TenantID, since, sqlEnvs(f.env), f.status, f.service, now.Add(-patternStaleAfter))
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer crows.Close()
	for crows.Next() {
		var kind string
		var n, active int
		if err := crows.Scan(&kind, &n, &active); err != nil {
			s.internalError(w, err)
			return
		}
		out.Counts[kind] = n
		out.Total += n
		out.Active += active
	}
	if err := crows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) failurePatternGet(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !patternIDRe.MatchString(id) {
		writeError(w, http.StatusNotFound, "failure pattern not found")
		return
	}
	var p FailurePattern
	var evidence []byte
	err := s.store.DB.QueryRow(r.Context(), `
		SELECT id, environment, kind, caller, callee, operation, started_at, last_seen, ended_at, status, confidence, severity,
		       summary, sample_traces, `+patternChain+`, evidence
		FROM failure_patterns WHERE tenant_id = $1 AND id = $2`, sess.TenantID, id).
		Scan(&p.ID, &p.Environment, &p.Kind, &p.Caller, &p.Callee, &p.Operation, &p.StartedAt, &p.LastSeen, &p.EndedAt,
			&p.Status, &p.Confidence, &p.Severity, &p.Summary, &p.SampleTraces, &p.Chain, &evidence)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "failure pattern not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	p.finish(time.Now())
	if json.Valid(evidence) {
		p.Evidence = evidence
	} else {
		p.Evidence = json.RawMessage(`{}`)
	}
	writeJSON(w, http.StatusOK, p)
}
