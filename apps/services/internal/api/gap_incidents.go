package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// Module incidents: declare an incident, give it a severity, a commander
// and a status, link the alerts and services involved, and keep a timeline
// of what happened (Datadog Incident Management, New Relic issues, PagerDuty
// style). Every change writes a timeline entry with its author.

var (
	incidentSeverities = map[string]bool{"sev1": true, "sev2": true, "sev3": true, "sev4": true}
	incidentStatuses   = map[string]bool{"investigating": true, "identified": true, "monitoring": true, "resolved": true}
)

const maxOpenIncidents = 500

// Incident is what the API answers.
type Incident struct {
	ID         string     `json:"id"`
	Number     int        `json:"number"`
	Title      string     `json:"title"`
	Severity   string     `json:"severity"`
	Status     string     `json:"status"`
	Commander  string     `json:"commander"`
	Summary    string     `json:"summary"`
	Services   []string   `json:"services"`
	AlertIDs   []string   `json:"alert_ids"`
	CreatedBy  string     `json:"created_by"`
	StartedAt  time.Time  `json:"started_at"`
	ResolvedAt *time.Time `json:"resolved_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

// incidentPatch is a create or an update: nil fields are left alone.
type incidentPatch struct {
	Title     *string   `json:"title"`
	Severity  *string   `json:"severity"`
	Status    *string   `json:"status"`
	Commander *string   `json:"commander"`
	Summary   *string   `json:"summary"`
	Services  *[]string `json:"services"`
	AlertIDs  *[]string `json:"alert_ids"`
}

func cleanList(in []string, max, each int) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, x := range in {
		if x = strings.TrimSpace(x); x != "" && len(x) <= each && !seen[x] && len(out) < max {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

// apply checks the patch and applies it to inc, returning the timeline
// entries the change writes.
func (p incidentPatch) apply(inc *Incident) ([][2]string, error) {
	var log [][2]string
	if p.Title != nil {
		t := strings.TrimSpace(*p.Title)
		if t == "" || len(t) > 200 {
			return nil, errors.New("title is required (at most 200 characters)")
		}
		if inc.Title != "" && t != inc.Title {
			log = append(log, [2]string{"title", "Title changed to " + t})
		}
		inc.Title = t
	}
	if p.Severity != nil {
		if !incidentSeverities[*p.Severity] {
			return nil, errors.New("severity must be sev1, sev2, sev3 or sev4")
		}
		if inc.Severity != "" && *p.Severity != inc.Severity {
			log = append(log, [2]string{"severity", fmt.Sprintf("Severity %s to %s", strings.ToUpper(inc.Severity), strings.ToUpper(*p.Severity))})
		}
		inc.Severity = *p.Severity
	}
	if p.Status != nil {
		if !incidentStatuses[*p.Status] {
			return nil, errors.New("status must be investigating, identified, monitoring or resolved")
		}
		if inc.Status != "" && *p.Status != inc.Status {
			log = append(log, [2]string{"status", fmt.Sprintf("Status %s to %s", inc.Status, *p.Status)})
		}
		inc.Status = *p.Status
	}
	if p.Commander != nil {
		c := strings.TrimSpace(*p.Commander)
		if len(c) > 100 {
			return nil, errors.New("commander is longer than 100 characters")
		}
		if c != inc.Commander && (inc.ID != "" || c != "") {
			msg := "Commander is now " + c
			if c == "" {
				msg = "Commander removed"
			}
			log = append(log, [2]string{"commander", msg})
		}
		inc.Commander = c
	}
	if p.Summary != nil {
		if len(*p.Summary) > 5000 {
			return nil, errors.New("summary is longer than 5000 characters")
		}
		inc.Summary = strings.TrimSpace(*p.Summary)
	}
	if p.Services != nil {
		svcs := cleanList(*p.Services, 30, 200)
		if inc.ID != "" && strings.Join(svcs, ",") != strings.Join(inc.Services, ",") {
			log = append(log, [2]string{"link", "Services: " + strings.Join(svcs, ", ")})
		}
		inc.Services = svcs
	}
	if p.AlertIDs != nil {
		ids := cleanList(*p.AlertIDs, 30, 64)
		if inc.ID != "" && strings.Join(ids, ",") != strings.Join(inc.AlertIDs, ",") {
			log = append(log, [2]string{"link", fmt.Sprintf("Linked alerts: %d", len(ids))})
		}
		inc.AlertIDs = ids
	}
	return log, nil
}

const incidentCols = `id, number, title, severity, status, commander, summary, services, alert_ids, created_by, started_at, resolved_at, updated_at`

func scanIncident(row pgx.Row) (Incident, error) {
	var i Incident
	err := row.Scan(&i.ID, &i.Number, &i.Title, &i.Severity, &i.Status, &i.Commander, &i.Summary, &i.Services, &i.AlertIDs,
		&i.CreatedBy, &i.StartedAt, &i.ResolvedAt, &i.UpdatedAt)
	if i.Services == nil {
		i.Services = []string{}
	}
	if i.AlertIDs == nil {
		i.AlertIDs = []string{}
	}
	return i, err
}

func (s *Server) incidentsList(w http.ResponseWriter, r *http.Request, sess Session) {
	status := r.URL.Query().Get("status")
	where := ""
	switch status {
	case "", "all":
	case "open":
		where = " AND status <> 'resolved'"
	case "resolved":
		where = " AND status = 'resolved'"
	default:
		writeError(w, http.StatusBadRequest, "status must be open, resolved or all")
		return
	}
	rows, err := s.store.DB.Query(r.Context(), `SELECT `+incidentCols+` FROM incidents WHERE tenant_id = $1`+where+` ORDER BY started_at DESC LIMIT 500`, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []Incident{}
	for rows.Next() {
		i, err := scanIncident(rows)
		if err != nil {
			s.internalError(w, err)
			return
		}
		out = append(out, i)
	}
	// Mean time to resolve and counts over the last 30 days.
	var open, resolved30 int
	var mttr *float64
	err = s.store.DB.QueryRow(r.Context(), `SELECT count(*) FILTER (WHERE status <> 'resolved'),
		count(*) FILTER (WHERE status = 'resolved' AND resolved_at > now() - interval '30 days'),
		avg(extract(epoch FROM resolved_at - started_at)) FILTER (WHERE status = 'resolved' AND resolved_at > now() - interval '30 days')
		FROM incidents WHERE tenant_id = $1`, sess.TenantID).Scan(&open, &resolved30, &mttr)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"incidents": out, "open": open, "resolved_30d": resolved30, "mttr_seconds_30d": mttr})
}

func (s *Server) incidentCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var p incidentPatch
	if err := readJSON(r, &p); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	inc := Incident{Severity: "sev3", Status: "investigating", Services: []string{}, AlertIDs: []string{}}
	if p.Title == nil {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	if _, err := p.apply(&inc); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	inc.ID = randomHex(8)
	tx, err := s.store.DB.Begin(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer tx.Rollback(r.Context()) //nolint:errcheck // no-op after commit
	// One number per account; the advisory lock keeps two creates apart.
	if _, err := tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtext('incidents:' || $1))`, sess.TenantID); err != nil {
		s.internalError(w, err)
		return
	}
	var openCount int
	if err := tx.QueryRow(r.Context(), `SELECT count(*) FROM incidents WHERE tenant_id = $1 AND status <> 'resolved'`, sess.TenantID).Scan(&openCount); err != nil {
		s.internalError(w, err)
		return
	}
	if openCount >= maxOpenIncidents {
		writeError(w, http.StatusConflict, fmt.Sprintf("at most %d open incidents per account", maxOpenIncidents))
		return
	}
	var resolvedAt *time.Time
	if inc.Status == "resolved" {
		now := time.Now()
		resolvedAt = &now
	}
	_, err = tx.Exec(r.Context(), `INSERT INTO incidents (id, tenant_id, number, title, severity, status, commander, summary, services, alert_ids, created_by, resolved_at)
		VALUES ($1, $2, (SELECT coalesce(max(number), 0) + 1 FROM incidents WHERE tenant_id = $2), $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
		inc.ID, sess.TenantID, inc.Title, inc.Severity, inc.Status, inc.Commander, inc.Summary, inc.Services, inc.AlertIDs, sess.Username, resolvedAt)
	if err != nil {
		s.internalError(w, err)
		return
	}
	msg := fmt.Sprintf("Declared %s: %s", strings.ToUpper(inc.Severity), inc.Title)
	if _, err := tx.Exec(r.Context(), `INSERT INTO incident_events (incident_id, author, kind, body) VALUES ($1, $2, 'created', $3)`, inc.ID, sess.Username, msg); err != nil {
		s.internalError(w, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.internalError(w, err)
		return
	}
	r.SetPathValue("id", inc.ID)
	w.WriteHeader(http.StatusCreated)
	s.incidentGet(w, r, sess)
}

func (s *Server) incidentGet(w http.ResponseWriter, r *http.Request, sess Session) {
	inc, err := scanIncident(s.store.DB.QueryRow(r.Context(), `SELECT `+incidentCols+` FROM incidents WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "incident not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	rows, err := s.store.DB.Query(r.Context(), `SELECT at, author, kind, body FROM incident_events WHERE incident_id = $1 ORDER BY at, id`, inc.ID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	timeline := []map[string]any{}
	for rows.Next() {
		var at time.Time
		var author, kind, body string
		if err := rows.Scan(&at, &author, &kind, &body); err != nil {
			s.internalError(w, err)
			return
		}
		timeline = append(timeline, map[string]any{"at": at, "author": author, "kind": kind, "body": body})
	}
	rows.Close()
	// Linked alerts with their current state, while the alerts module is on.
	alerts := []map[string]any{}
	if len(inc.AlertIDs) > 0 && s.moduleOn(r.Context(), sess, features.Alerts) {
		ar, err := s.store.DB.Query(r.Context(), `SELECT r.id::text, r.name, r.severity, coalesce(st.state, 'ok'), st.since
			FROM alert_rules r LEFT JOIN alert_states st ON st.rule_id = r.id
			WHERE r.tenant_id = $1 AND r.id::text = ANY($2)`, sess.TenantID, inc.AlertIDs)
		if err != nil {
			s.internalError(w, err)
			return
		}
		defer ar.Close()
		for ar.Next() {
			var id, name, sev, state string
			var since *time.Time
			if err := ar.Scan(&id, &name, &sev, &state, &since); err != nil {
				s.internalError(w, err)
				return
			}
			alerts = append(alerts, map[string]any{"id": id, "name": name, "severity": sev, "state": state, "since": since})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"incident": inc, "timeline": timeline, "alerts": alerts})
}

func (s *Server) incidentUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	var p incidentPatch
	if err := readJSON(r, &p); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	tx, err := s.store.DB.Begin(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer tx.Rollback(r.Context()) //nolint:errcheck // no-op after commit
	inc, err := scanIncident(tx.QueryRow(r.Context(), `SELECT `+incidentCols+` FROM incidents WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, sess.TenantID, r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "incident not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	wasResolved := inc.Status == "resolved"
	log, err := p.apply(&inc)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	resolvedAt := inc.ResolvedAt
	switch {
	case inc.Status == "resolved" && !wasResolved:
		now := time.Now()
		resolvedAt = &now
	case inc.Status != "resolved":
		resolvedAt = nil
	}
	_, err = tx.Exec(r.Context(), `UPDATE incidents SET title = $3, severity = $4, status = $5, commander = $6, summary = $7, services = $8,
		alert_ids = $9, resolved_at = $10, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		sess.TenantID, inc.ID, inc.Title, inc.Severity, inc.Status, inc.Commander, inc.Summary, inc.Services, inc.AlertIDs, resolvedAt)
	if err != nil {
		s.internalError(w, err)
		return
	}
	for _, e := range log {
		if _, err := tx.Exec(r.Context(), `INSERT INTO incident_events (incident_id, author, kind, body) VALUES ($1, $2, $3, $4)`, inc.ID, sess.Username, e[0], e[1]); err != nil {
			s.internalError(w, err)
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		s.internalError(w, err)
		return
	}
	s.incidentGet(w, r, sess)
}

func (s *Server) incidentNote(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Body string `json:"body"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	body := strings.TrimSpace(req.Body)
	if body == "" || len(body) > 5000 {
		writeError(w, http.StatusBadRequest, "a note has from 1 to 5000 characters")
		return
	}
	tag, err := s.store.DB.Exec(r.Context(), `INSERT INTO incident_events (incident_id, author, kind, body)
		SELECT id, $3, 'note', $4 FROM incidents WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id"), sess.Username, body)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "incident not found")
		return
	}
	_, _ = s.store.DB.Exec(r.Context(), `UPDATE incidents SET updated_at = now() WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id"))
	s.incidentGet(w, r, sess)
}

func (s *Server) incidentDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	tag, err := s.store.DB.Exec(r.Context(), `DELETE FROM incidents WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "incident not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) incidentsRoutes(rt routes) {
	rt.authed("GET /api/incidents", s.incidentsList)
	rt.authed("POST /api/incidents", s.incidentCreate)
	rt.authed("GET /api/incidents/{id}", s.incidentGet)
	rt.authed("PUT /api/incidents/{id}", s.incidentUpdate)
	rt.authed("DELETE /api/incidents/{id}", s.incidentDelete)
	rt.authed("POST /api/incidents/{id}/notes", s.incidentNote)
}
