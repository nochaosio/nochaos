package api

import (
	"math"
	"net/http"
	"sort"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/anomaly"
	"github.com/nochaosio/nochaos/apps/services/internal/redq"
)

// Module anomalies: every service's throughput, error rate and p95 latency
// over the last 24 hours, the last 15 minutes judged against the rest with
// a robust baseline (internal/anomaly). No rule to write: what Watchdog,
// Davis and New Relic baselines do for every entity.

const (
	anomalyBaseline = 24 * time.Hour
	anomalyStep     = 5 * time.Minute
	anomalyRecent   = 3 // points of anomalyStep: the last 15 minutes
)

// anomalySignals are the RED signals judged, with what counts as a change.
var anomalySignals = []struct {
	key, label, unit string
	rules            anomaly.Rules
}{
	{"throughput", "Throughput", "reqps", anomaly.Rules{Direction: anomaly.Both, MinAbs: 0.02, MinRel: 0.5, Floor: 0.005}},
	{"errors", "Error rate", "percentunit", anomaly.Rules{Direction: anomaly.Up, MinAbs: 0.01, MinRel: 0.5, Floor: 0.002}},
	{"latency", "Latency p95", "ms", anomaly.Rules{Direction: anomaly.Up, MinAbs: 20, MinRel: 0.25, Floor: 2}},
}

// anomalyRow is one service and signal.
type anomalyRow struct {
	Service string          `json:"service"`
	Signal  string          `json:"signal"`
	Label   string          `json:"label"`
	Unit    string          `json:"unit"`
	Verdict anomaly.Verdict `json:"verdict"`
	// Kind names a telemetry-volume finding: stopped or spike ("" otherwise).
	Kind   string       `json:"kind,omitempty"`
	Points [][2]float64 `json:"points"` // the last 6 hours, for the chart
}

func (s *Server) anomaliesList(w http.ResponseWriter, r *http.Request, sess Session) {
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	sel := withEnv(serverSel, envList)
	threshold := anomaly.Sensitivity(r.URL.Query().Get("sensitivity"))
	ts := redq.Q{By: lService, Sel: sel, Window: anomalyStep}
	jobs := []queryJob{
		{name: "throughput", range_: true, q: ts.Rate()},
		{name: "errors", range_: true, q: ts.ErrorRatio()},
		{name: "latency", range_: true, q: ts.Quantile(0.95)},
	}
	now := time.Now().Truncate(time.Minute)
	res, err := s.runAll(r.Context(), sess.TenantID, jobs, now, anomalyBaseline, anomalyStep)
	if err != nil {
		s.backendError(w, "metrics", err)
		return
	}
	learning := 0
	rows := judgeAnomalies(res, now, threshold, &learning)
	// Telemetry volume (spans of every kind and log records): stopped and
	// spike. Shown with the RED rows; a store error is reported, never read
	// as silence.
	volumeErr := ""
	if counts, err := s.telemetryVolume(r.Context(), sess.TenantID, envList, now); err != nil {
		volumeErr = err.Error()
	} else {
		rows = append(judgeVolume(counts), rows...)
		sort.SliceStable(rows, func(i, j int) bool { return rows[i].Verdict.Anomalous && !rows[j].Verdict.Anomalous })
	}
	all := r.URL.Query().Get("all") == "1"
	out := []anomalyRow{}
	services := map[string]bool{}
	for _, set := range res {
		for _, smp := range set {
			if n := smp.Metric[lService]; n != "" {
				services[n] = true
			}
		}
	}
	for _, row := range rows {
		if all || row.Verdict.Anomalous {
			out = append(out, row)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"anomalies": out, "services": len(services), "signals": len(rows), "learning": learning, "threshold": threshold,
		"baseline_hours": int(anomalyBaseline.Hours()), "recent_minutes": int(anomalyStep.Minutes()) * anomalyRecent,
		"evaluated_at": now, "volume_error": volumeErr,
	})
}

// judgeAnomalies runs the detector on every series of the three queries.
// Throughput gaps are zero (no calls); ratios and latency gaps stay empty.
func judgeAnomalies(res map[string][]promSample, now time.Time, threshold float64, learning *int) []anomalyRow {
	rows := []anomalyRow{}
	for _, sig := range anomalySignals {
		for _, smp := range res[sig.key] {
			svc := smp.Metric[lService]
			if svc == "" {
				continue
			}
			pts := make([][2]float64, 0, len(smp.Values))
			for _, v := range smp.Values {
				t, _ := v[0].(float64)
				pts = append(pts, [2]float64{t, sampleValue(v)})
			}
			if sig.key == "throughput" && len(pts) > 0 {
				// Steps without calls are zero, but only since the service
				// first showed up: before that it did not exist (a new service,
				// or a store that started an hour ago) and a baseline of zeros
				// would flag every service as a spike.
				first := pts[0][0]
				filled := zeroFill(pts, now, anomalyBaseline, anomalyStep)
				pts = pts[:0]
				for _, p := range filled {
					if p[0] >= first {
						pts = append(pts, p)
					}
				}
			}
			xs := make([]float64, len(pts))
			for i, p := range pts {
				xs[i] = p[1]
			}
			v := anomaly.Detect(xs, anomalyRecent, threshold, sig.rules)
			if math.IsNaN(v.Current) {
				*learning++ // not enough history to judge yet
				continue
			}
			cut := float64(now.Add(-6 * time.Hour).Unix())
			recent := [][2]float64{}
			for _, p := range pts {
				if p[0] >= cut && !math.IsNaN(p[1]) {
					recent = append(recent, p)
				}
			}
			rows = append(rows, anomalyRow{Service: svc, Signal: sig.key, Label: sig.label, Unit: sig.unit, Verdict: v, Points: recent})
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].Verdict.Anomalous != rows[j].Verdict.Anomalous {
			return rows[i].Verdict.Anomalous
		}
		return math.Abs(rows[i].Verdict.Score) > math.Abs(rows[j].Verdict.Score)
	})
	return rows
}

func (s *Server) anomaliesRoutes(rt routes) {
	rt.heavy("GET /api/anomalies", s.anomaliesList)
}
