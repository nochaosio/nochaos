package api

import (
	"errors"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// Error tracking views over the groups Flink maintains (docs/decisions.md D24).

type ErrorGroup struct {
	Fingerprint  string       `json:"fingerprint"`
	Environment  string       `json:"environment"`
	Service      string       `json:"service"`
	Operation    string       `json:"operation"`
	Type         string       `json:"type"`
	Message      string       `json:"message"`
	FirstSeen    time.Time    `json:"first_seen"`
	LastSeen     time.Time    `json:"last_seen"`
	Total        int64        `json:"total"`
	InRange      int64        `json:"in_range"`
	Spark        [][2]float64 `json:"spark"`
	Stacktrace   string       `json:"stacktrace,omitempty"`
	SampleTraces []string     `json:"sample_traces,omitempty"`
}

// errorTotalSQL is a group's all-time count: the job's running total, but
// never less than the per-minute counts still stored. The job writes its
// total as an absolute value from state; after a restart without state the
// total starts over, and the job's total alone would leave new errors
// uncounted while the minutes (the source of truth for any range) keep
// adding up.
func errorTotalSQL(g string) string {
	return `GREATEST(` + g + `.total, (SELECT coalesce(sum(a.count), 0) FROM error_minutes a
		WHERE a.tenant_id = ` + g + `.tenant_id AND a.fingerprint = ` + g + `.fingerprint)) AS total`
}

func (s *Server) errorsList(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	envList, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	since := time.Now().Add(-rng)
	// The all-time totals sum every stored minute of a group: computed for
	// the 200 groups listed only, after the LIMIT.
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT x.fingerprint, x.environment, x.service, x.operation, x.error_type, x.message, x.first_seen, x.last_seen,
		       `+errorTotalSQL("x")+`, x.in_range
		FROM (
			SELECT g.tenant_id, g.fingerprint, g.environment, g.service, g.operation, g.error_type, g.message, g.first_seen, g.last_seen, g.total,
			       coalesce(sum(m.count), 0) AS in_range
			FROM error_groups g
			JOIN error_minutes m ON m.tenant_id = g.tenant_id AND m.fingerprint = g.fingerprint AND m.minute >= $2
			WHERE g.tenant_id = $1 AND (coalesce(cardinality($3::text[]), 0) = 0 OR g.environment = ANY($3::text[])) AND ($4 = '' OR g.service = $4)
			GROUP BY g.tenant_id, g.fingerprint, g.environment, g.service, g.operation, g.error_type, g.message, g.first_seen, g.last_seen, g.total
			ORDER BY in_range DESC LIMIT 200
		) x
		ORDER BY x.in_range DESC`, sess.TenantID, since, sqlEnvs(envList), q.Get("service"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []ErrorGroup{}
	index := map[string]int{}
	for rows.Next() {
		var g ErrorGroup
		if err := rows.Scan(&g.Fingerprint, &g.Environment, &g.Service, &g.Operation, &g.Type, &g.Message, &g.FirstSeen, &g.LastSeen, &g.Total, &g.InRange); err != nil {
			s.internalError(w, err)
			return
		}
		g.Spark = [][2]float64{}
		index[g.Fingerprint] = len(out)
		out = append(out, g)
	}
	if len(out) > 0 {
		// Sparklines: per-minute (or coarser) counts over the range.
		bucket := int64(rng.Seconds()) / 30
		if bucket < 60 {
			bucket = 60
		}
		srows, err := s.store.DB.Query(r.Context(), `
			SELECT fingerprint, (extract(epoch FROM minute)::bigint / $3) * $3 AS b, sum(count)
			FROM error_minutes WHERE tenant_id = $1 AND minute >= $2 AND fingerprint = ANY($4)
			GROUP BY fingerprint, b ORDER BY b`, sess.TenantID, since, bucket, slices.Collect(maps.Keys(index)))
		if err == nil {
			defer srows.Close()
			for srows.Next() {
				var fp string
				var b, n int64
				if srows.Scan(&fp, &b, &n) == nil {
					if i, ok := index[fp]; ok {
						out[i].Spark = append(out[i].Spark, [2]float64{float64(b), float64(n)})
					}
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) errorGet(w http.ResponseWriter, r *http.Request, sess Session) {
	var g ErrorGroup
	err := s.store.DB.QueryRow(r.Context(), `
		SELECT g.fingerprint, g.environment, g.service, g.operation, g.error_type, g.message, g.stacktrace, g.first_seen, g.last_seen,
		       `+errorTotalSQL("g")+`, g.sample_traces
		FROM error_groups g WHERE g.tenant_id = $1 AND g.fingerprint = $2`, sess.TenantID, r.PathValue("fp")).
		Scan(&g.Fingerprint, &g.Environment, &g.Service, &g.Operation, &g.Type, &g.Message, &g.Stacktrace, &g.FirstSeen, &g.LastSeen, &g.Total, &g.SampleTraces)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "error group not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	hours, _ := strconv.Atoi(r.URL.Query().Get("hours"))
	if hours <= 0 || hours > 24*30 {
		hours = 24
	}
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT extract(epoch FROM minute)::bigint, count FROM error_minutes
		WHERE tenant_id = $1 AND fingerprint = $2 AND minute >= now() - make_interval(hours => $3) ORDER BY minute`, sess.TenantID, g.Fingerprint, hours)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	g.Spark = [][2]float64{}
	for rows.Next() {
		var t, n int64
		if rows.Scan(&t, &n) == nil {
			g.Spark = append(g.Spark, [2]float64{float64(t), float64(n)})
		}
	}
	writeJSON(w, http.StatusOK, g)
}
