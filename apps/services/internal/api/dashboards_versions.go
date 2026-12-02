package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// Stars and version history of native dashboards. Every save (PUT, restore)
// copies the content it replaces to dashboard_versions with the version it
// had and who saved it; the newest maxVersions copies are kept, so a change
// and a restore can always be undone.

const maxVersions = 30

var (
	errDashboardNotFound = errors.New("dashboard not found")
	errDashboardTitle    = errors.New("a dashboard with this title already exists")
)

// saveDashboard validates d with the modules of the account and stores it
// over the dashboard of the path, then answers the saved dashboard.
func (s *Server) saveDashboard(w http.ResponseWriter, r *http.Request, sess Session, d Dashboard) bool {
	set := s.modules(r.Context(), sess)
	if err := d.validate(set); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return false
	}
	err := s.updateDashboard(r.Context(), sess, r.PathValue("id"), d, set.On(features.Templates))
	switch {
	case errors.Is(err, errDashboardNotFound):
		writeError(w, http.StatusNotFound, err.Error())
		return false
	case errors.Is(err, errDashboardTitle):
		writeError(w, http.StatusConflict, err.Error())
		return false
	case err != nil:
		s.internalError(w, err)
		return false
	}
	s.dashboardGet(w, r, sess)
	return true
}

// updateDashboard stores a validated dashboard in one transaction: the
// current content goes to the history, the row gets the new one and the
// next version. Without the templates module the stored variables stay.
func (s *Server) updateDashboard(ctx context.Context, sess Session, id string, d Dashboard, templates bool) error {
	panels, _ := json.Marshal(d.Panels)
	vars, _ := json.Marshal(d.Variables)
	tx, err := s.store.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after Commit
	var old int
	err = tx.QueryRow(ctx, `SELECT version FROM dashboards WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, sess.TenantID, id).Scan(&old)
	if errors.Is(err, pgx.ErrNoRows) {
		return errDashboardNotFound
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO dashboard_versions (dashboard_id, tenant_id, version, title, description, tags, panels, variables, layout, created_by, created_at)
		SELECT id, tenant_id, version, title, description, tags, panels, variables, layout, updated_by, updated_at
		FROM dashboards WHERE tenant_id = $1 AND id = $2
		ON CONFLICT (dashboard_id, version) DO NOTHING`, sess.TenantID, id); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE dashboards SET title = $3, description = $4, tags = $5, panels = $6,
		variables = CASE WHEN $7 THEN $8::jsonb ELSE variables END, layout = $9, version = version + 1,
		updated_by = $10, updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, sess.TenantID, id, d.Title, d.Description, d.Tags, panels, templates, vars, d.layoutJSON(), sess.Username)
	if uniqueTitle(err) {
		return errDashboardTitle
	}
	if err != nil {
		return err
	}
	// The row is now old+1; keep the history old-maxVersions+1..old.
	if _, err := tx.Exec(ctx, `DELETE FROM dashboard_versions WHERE dashboard_id = $1 AND version <= $2`, id, old-maxVersions); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// dashboardStar answers PUT and DELETE /api/dashboards/{id}/star: stars are
// personal, so any role may set its own (requiredRole lets viewers in).
func (s *Server) dashboardStar(w http.ResponseWriter, r *http.Request, sess Session) {
	if sess.ReadOnly {
		writeError(w, http.StatusForbidden, "this account is shared and read-only")
		return
	}
	id := r.PathValue("id")
	var found bool
	if err := s.store.DB.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM dashboards WHERE tenant_id = $1 AND id = $2)`, sess.TenantID, id).Scan(&found); err != nil {
		s.internalError(w, err)
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "dashboard not found")
		return
	}
	var err error
	if r.Method == http.MethodDelete {
		_, err = s.store.DB.Exec(r.Context(), `DELETE FROM dashboard_stars WHERE tenant_id = $1 AND username = $2 AND dashboard_id = $3`, sess.TenantID, sess.Username, id)
	} else {
		_, err = s.store.DB.Exec(r.Context(), `INSERT INTO dashboard_stars (tenant_id, username, dashboard_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, sess.TenantID, sess.Username, id)
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// dashboardVersions answers GET /api/dashboards/{id}/versions: the current
// version (current: true) and the kept history, newest first.
func (s *Server) dashboardVersions(w http.ResponseWriter, r *http.Request, sess Session) {
	rows, err := s.store.DB.Query(r.Context(), `
		SELECT version, title, jsonb_array_length(panels), updated_by, updated_at, true FROM dashboards WHERE tenant_id = $1 AND id = $2
		UNION ALL
		SELECT v.version, v.title, jsonb_array_length(v.panels), v.created_by, v.created_at, false FROM dashboard_versions v
		JOIN dashboards d ON d.id = v.dashboard_id AND d.tenant_id = $1
		WHERE v.dashboard_id = $2 AND v.tenant_id = $1
		ORDER BY 1 DESC`, sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	type version struct {
		Version   int       `json:"version"`
		Title     string    `json:"title"`
		Panels    int       `json:"panels"`
		CreatedBy string    `json:"created_by"`
		CreatedAt time.Time `json:"created_at"`
		Current   bool      `json:"current"`
	}
	out := []version{}
	for rows.Next() {
		var v version
		if err := rows.Scan(&v.Version, &v.Title, &v.Panels, &v.CreatedBy, &v.CreatedAt, &v.Current); err != nil {
			s.internalError(w, err)
			return
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, err)
		return
	}
	if len(out) == 0 {
		writeError(w, http.StatusNotFound, "dashboard not found")
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// loadVersion reads one version of a dashboard of the account: the current
// row or a copy in the history.
func (s *Server) loadVersion(ctx context.Context, tenant, id string, version int) (Dashboard, error) {
	d, err := scanDashboard(s.store.DB.QueryRow(ctx, `SELECT `+dashboardCols+` FROM dashboards WHERE tenant_id = $1 AND id = $2`, tenant, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return d, errDashboardNotFound
	}
	if err != nil || d.Version == version {
		return d, err
	}
	var raw, vars, layout []byte
	v := Dashboard{ID: id, Version: version, CreatedAt: d.CreatedAt}
	err = s.store.DB.QueryRow(ctx, `SELECT title, description, tags, panels, variables, layout, created_by, created_at
		FROM dashboard_versions WHERE tenant_id = $1 AND dashboard_id = $2 AND version = $3`, tenant, id, version).
		Scan(&v.Title, &v.Description, &v.Tags, &raw, &vars, &layout, &v.CreatedBy, &v.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return v, errVersionNotFound
	}
	if err != nil {
		return v, err
	}
	return v, v.decode(raw, vars, layout)
}

var errVersionNotFound = errors.New("version not found")

// versionParam reads {version} of the path.
func versionParam(w http.ResponseWriter, r *http.Request) (int, bool) {
	n, err := strconv.Atoi(r.PathValue("version"))
	if err != nil || n < 1 {
		writeError(w, http.StatusBadRequest, "version must be a positive number")
		return 0, false
	}
	return n, true
}

// dashboardVersionGet answers GET /api/dashboards/{id}/versions/{version}:
// the dashboard as it was (created_by and updated_at: who saved that
// version and when).
func (s *Server) dashboardVersionGet(w http.ResponseWriter, r *http.Request, sess Session) {
	n, ok := versionParam(w, r)
	if !ok {
		return
	}
	d, err := s.loadVersion(r.Context(), sess.TenantID, r.PathValue("id"), n)
	if errors.Is(err, errDashboardNotFound) || errors.Is(err, errVersionNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !s.moduleOn(r.Context(), sess, features.Templates) {
		d.Variables = []Variable{}
	}
	writeJSON(w, http.StatusOK, d)
}

// dashboardVersionRestore answers POST /api/dashboards/{id}/versions/{version}/restore:
// the old content, checked with the modules the account has now, saved as a
// new version (so a restore can be undone too).
func (s *Server) dashboardVersionRestore(w http.ResponseWriter, r *http.Request, sess Session) {
	n, ok := versionParam(w, r)
	if !ok {
		return
	}
	d, err := s.loadVersion(r.Context(), sess.TenantID, r.PathValue("id"), n)
	if errors.Is(err, errDashboardNotFound) || errors.Is(err, errVersionNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	if s.saveDashboard(w, r, sess, d) {
		s.audit(r, sess, "dashboard.restore", auditTarget{Type: "dashboard", ID: r.PathValue("id"), Label: d.Title}, map[string]any{"version": n})
	}
}
