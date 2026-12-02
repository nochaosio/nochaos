package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Deployment tracking over the rows the trace-analytics Flink job writes
// (io.nochaos.oop.stream.deploy): a new service.version is a deployment,
// its operations are compared with the previous version (baseline before the
// deploy and concurrent traffic during a canary, kept separate) and judged at
// 5, 15 and 30 minutes. The rollout chart comes from the per-minute timeline
// the job stores in the deployment summary (30 minutes before the deploy to
// the end of the rollout tracking).

// DeploymentSide summarizes one side of a comparison.
type DeploymentSide struct {
	Count     int64   `json:"count"`
	Errors    int64   `json:"errors"`
	ErrorRate float64 `json:"error_rate"`
	P50MS     float64 `json:"p50_ms"`
	P95MS     float64 `json:"p95_ms"`
}

// DeploymentPoint is one minute of the rollout: the new, previous and other versions.
type DeploymentPoint struct {
	T          int64   `json:"t"`
	NewCount   int64   `json:"new_count"`
	NewErrors  int64   `json:"new_errors"`
	NewP95MS   float64 `json:"new_p95_ms"`
	PrevCount  int64   `json:"prev_count"`
	PrevErrors int64   `json:"prev_errors"`
	PrevP95MS  float64 `json:"prev_p95_ms"`
	OtherCount int64   `json:"other_count"`
}

// deploymentSummary is the jsonb the job writes in deployments.summary.
type deploymentSummary struct {
	Baseline      DeploymentSide    `json:"baseline"`
	Concurrent    DeploymentSide    `json:"concurrent"`
	Candidate     DeploymentSide    `json:"candidate"`
	Operations    int               `json:"operations"`
	Verdicts      map[string]int    `json:"verdicts"`
	CheckpointMin int               `json:"checkpoint_min"`
	Final         bool              `json:"final"`
	OpsOverflow   int64             `json:"ops_overflow"`
	Timeline      []DeploymentPoint `json:"timeline"`
}

// Deployment is one row of the list, with its KPIs.
type Deployment struct {
	ID              string         `json:"id"`
	Environment     string         `json:"environment"`
	Service         string         `json:"service"`
	Version         string         `json:"version"`
	PreviousVersion string         `json:"previous_version"`
	StartedAt       time.Time      `json:"started_at"`
	LastSeen        time.Time      `json:"last_seen"`
	Status          string         `json:"status"`
	Verdict         string         `json:"verdict"`
	VerdictAt       *time.Time     `json:"verdict_at"`
	Comparison      string         `json:"comparison"`
	NewShare        float64        `json:"new_share"`
	Final           bool           `json:"final"`
	CheckpointMin   int            `json:"checkpoint_min"`
	Operations      int            `json:"operations"`
	Regressions     int            `json:"regressions"`
	Improvements    int            `json:"improvements"`
	Inconclusive    int            `json:"inconclusive"`
	OpsOverflow     int64          `json:"ops_overflow"`
	Baseline        DeploymentSide `json:"baseline"`
	Concurrent      DeploymentSide `json:"concurrent"`
	Candidate       DeploymentSide `json:"candidate"`
}

// DeploymentOperation compares one operation of the new version with the previous one.
type DeploymentOperation struct {
	Operation  string         `json:"operation"`
	Verdict    string         `json:"verdict"`
	Comparison string         `json:"comparison"`
	Reasons    []string       `json:"reasons"`
	Baseline   DeploymentSide `json:"baseline"`
	Concurrent DeploymentSide `json:"concurrent"`
	Candidate  DeploymentSide `json:"candidate"`
}

// DeploymentDetail is a deployment with its operations and rollout timeline.
type DeploymentDetail struct {
	Deployment
	Ops      []DeploymentOperation `json:"ops"`
	Timeline []DeploymentPoint     `json:"timeline"`
}

var (
	deploymentVerdicts = map[string]bool{"pending": true, "regression": true, "improvement": true, "neutral": true, "inconclusive": true}
	deploymentStatuses = map[string]bool{"in_progress": true, "completed": true, "rolled_back": true}
	deploymentIDRe     = regexp.MustCompile(`^[0-9a-f]{16}$`)
)

const (
	deploymentListLimit = 500
	deploymentOpsLimit  = 200
	deploymentFilterMax = 256
)

// applySummary copies the KPIs of the job's summary into d; a malformed summary leaves zeros.
func (d *Deployment) applySummary(raw []byte) deploymentSummary {
	var s deploymentSummary
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &s)
	}
	d.Final = s.Final
	d.CheckpointMin = s.CheckpointMin
	d.Operations = s.Operations
	d.Regressions = s.Verdicts["regression"]
	d.Improvements = s.Verdicts["improvement"]
	d.Inconclusive = s.Verdicts["inconclusive"]
	d.OpsOverflow = s.OpsOverflow
	d.Baseline = s.Baseline
	d.Concurrent = s.Concurrent
	d.Candidate = s.Candidate
	return s
}

// deploymentFilters validates the list query; the error message is safe to return.
func deploymentFilters(r *http.Request) (env []string, service, verdict, status string, err error) {
	q := r.URL.Query()
	service, verdict, status = q.Get("service"), q.Get("verdict"), q.Get("status")
	if len(service) > deploymentFilterMax {
		return nil, "", "", "", errors.New("service must be at most 256 characters")
	}
	if env, err = envs.Parse(q.Get("env")); err != nil {
		return nil, "", "", "", err
	}
	if verdict != "" && !deploymentVerdicts[verdict] {
		return nil, "", "", "", errors.New("verdict must be one of pending, regression, improvement, neutral, inconclusive")
	}
	if status != "" && !deploymentStatuses[status] {
		return nil, "", "", "", errors.New("status must be one of in_progress, completed, rolled_back")
	}
	return env, service, verdict, status, nil
}

func (s *Server) deploymentsList(w http.ResponseWriter, r *http.Request, sess Session) {
	env, service, verdict, status, err := deploymentFilters(r)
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
	// Started in the range, or still rolling out with traffic in the range.
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT id, environment, service, version, previous_version, started_at, last_seen, status, verdict, verdict_at,
		       comparison, new_share, summary - 'timeline'
		FROM deployments
		WHERE tenant_id = $1 AND (started_at >= $2 OR (status = 'in_progress' AND last_seen >= $2))
		  AND (coalesce(cardinality($3::text[]), 0) = 0 OR environment = ANY($3::text[])) AND ($4 = '' OR service = $4)
		  AND ($5 = '' OR verdict = $5) AND ($6 = '' OR status = $6)
		ORDER BY started_at DESC LIMIT $7`, sess.TenantID, since, sqlEnvs(env), service, verdict, status, deploymentListLimit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []Deployment{}
	for rows.Next() {
		var d Deployment
		var summary []byte
		if err := rows.Scan(&d.ID, &d.Environment, &d.Service, &d.Version, &d.PreviousVersion, &d.StartedAt, &d.LastSeen,
			&d.Status, &d.Verdict, &d.VerdictAt, &d.Comparison, &d.NewShare, &summary); err != nil {
			s.internalError(w, err)
			return
		}
		d.applySummary(summary)
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) deploymentGet(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if !deploymentIDRe.MatchString(id) {
		writeError(w, http.StatusNotFound, "deployment not found")
		return
	}
	var d DeploymentDetail
	var summary []byte
	err := s.store.DB.QueryRow(r.Context(), `
		SELECT id, environment, service, version, previous_version, started_at, last_seen, status, verdict, verdict_at,
		       comparison, new_share, summary
		FROM deployments WHERE tenant_id = $1 AND id = $2`, sess.TenantID, id).
		Scan(&d.ID, &d.Environment, &d.Service, &d.Version, &d.PreviousVersion, &d.StartedAt, &d.LastSeen,
			&d.Status, &d.Verdict, &d.VerdictAt, &d.Comparison, &d.NewShare, &summary)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "deployment not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	sum := d.applySummary(summary)
	d.Timeline = sum.Timeline
	if d.Timeline == nil {
		d.Timeline = []DeploymentPoint{}
	}

	rows, err := s.store.DB.Query(r.Context(), `
		SELECT operation, verdict, reasons, baseline, concurrent, candidate
		FROM deployment_operations WHERE tenant_id = $1 AND deployment_id = $2
		ORDER BY operation LIMIT $3`, sess.TenantID, id, deploymentOpsLimit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	d.Ops = []DeploymentOperation{}
	for rows.Next() {
		var o DeploymentOperation
		var base, conc, cand []byte
		if err := rows.Scan(&o.Operation, &o.Verdict, &o.Reasons, &base, &conc, &cand); err != nil {
			s.internalError(w, err)
			return
		}
		_ = json.Unmarshal(base, &o.Baseline)
		_ = json.Unmarshal(conc, &o.Concurrent)
		_ = json.Unmarshal(cand, &o.Candidate)
		o.Comparison, o.Reasons = splitComparison(o.Reasons)
		d.Ops = append(d.Ops, o)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	sortDeploymentOps(d.Ops)
	writeJSON(w, http.StatusOK, d)
}

// splitComparison extracts the "compared with <side>" reason the job puts
// first into its own field; "none" when the operation was not judged.
func splitComparison(reasons []string) (string, []string) {
	const prefix = "compared with "
	if len(reasons) > 0 && strings.HasPrefix(reasons[0], prefix) {
		return strings.TrimPrefix(reasons[0], prefix), append([]string{}, reasons[1:]...)
	}
	if reasons == nil {
		reasons = []string{}
	}
	return "none", reasons
}

// deploymentSeverity orders operations: regressions first, then improvements,
// inconclusive, pending and neutral.
func deploymentSeverity(verdict string) int {
	switch verdict {
	case "regression":
		return 0
	case "improvement":
		return 1
	case "inconclusive":
		return 2
	case "pending":
		return 3
	case "neutral":
		return 4
	}
	return 5
}

// sortDeploymentOps sorts by severity, then by the new version's traffic, then by name.
func sortDeploymentOps(ops []DeploymentOperation) {
	sort.SliceStable(ops, func(i, j int) bool {
		si, sj := deploymentSeverity(ops[i].Verdict), deploymentSeverity(ops[j].Verdict)
		if si != sj {
			return si < sj
		}
		if ops[i].Candidate.Count != ops[j].Candidate.Count {
			return ops[i].Candidate.Count > ops[j].Candidate.Count
		}
		return ops[i].Operation < ops[j].Operation
	})
}
