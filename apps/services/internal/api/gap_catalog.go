package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// Module catalog: what the team knows about each service that telemetry
// cannot tell (owner, team, tier, on-call, runbook, repository, chat), the
// services seen in APM merged with the ones typed in, and a scorecard of
// production readiness (Datadog Software Catalog and Scorecards, Dynatrace
// ownership, New Relic service levels and tags).

// CatalogEntry is one service of the catalog.
type CatalogEntry struct {
	Service     string    `json:"service"`
	Description string    `json:"description"`
	Team        string    `json:"team"`
	Owner       string    `json:"owner"`
	Tier        string    `json:"tier"`
	Lifecycle   string    `json:"lifecycle"`
	Oncall      string    `json:"oncall"`
	RunbookURL  string    `json:"runbook_url"`
	RepoURL     string    `json:"repo_url"`
	Chat        string    `json:"chat"`
	Language    string    `json:"language"`
	Tags        []string  `json:"tags"`
	UpdatedBy   string    `json:"updated_by"`
	UpdatedAt   time.Time `json:"updated_at"`
}

var (
	catalogTiers     = map[string]bool{"": true, "tier1": true, "tier2": true, "tier3": true}
	catalogLifecycle = map[string]bool{"": true, "experimental": true, "production": true, "deprecated": true}
)

func validURL(s string) bool {
	if s == "" {
		return true
	}
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && len(s) <= 500
}

func (e *CatalogEntry) validate() error {
	for _, f := range []*string{&e.Description, &e.Team, &e.Owner, &e.Oncall, &e.RunbookURL, &e.RepoURL, &e.Chat, &e.Language, &e.Tier, &e.Lifecycle} {
		*f = strings.TrimSpace(*f)
	}
	switch {
	case e.Service == "" || len(e.Service) > 200:
		return errors.New("service name is required (at most 200 characters)")
	case len(e.Description) > 2000:
		return errors.New("description is longer than 2000 characters")
	case len(e.Team) > 100 || len(e.Owner) > 100 || len(e.Oncall) > 200 || len(e.Chat) > 200 || len(e.Language) > 50:
		return errors.New("team and owner take at most 100 characters, on-call and chat 200, language 50")
	case !catalogTiers[e.Tier]:
		return errors.New("tier must be tier1, tier2, tier3 or empty")
	case !catalogLifecycle[e.Lifecycle]:
		return errors.New("lifecycle must be experimental, production, deprecated or empty")
	case !validURL(e.RunbookURL) || !validURL(e.RepoURL):
		return errors.New("runbook and repository must be http(s) links")
	}
	e.Tags = cleanList(e.Tags, 20, 50)
	return nil
}

// scorecardCheck is one rule of the production-readiness scorecard.
type scorecardCheck struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Pass  bool   `json:"pass"`
}

// scorecard grades an entry. hasSLO and hasAlert come from the account's
// SLOs and alert rules for the service.
func scorecard(e CatalogEntry, hasSLO, hasAlert, seen bool) ([]scorecardCheck, int) {
	checks := []scorecardCheck{
		{"owner", "Has an owner or a team", e.Owner != "" || e.Team != ""},
		{"tier", "Has a tier", e.Tier != ""},
		{"oncall", "Has an on-call rotation", e.Oncall != ""},
		{"runbook", "Has a runbook", e.RunbookURL != ""},
		{"repo", "Links its repository", e.RepoURL != ""},
		{"description", "Is described", e.Description != ""},
		{"telemetry", "Sends traces (seen in APM in 24 h)", seen},
		{"slo", "Has an SLO", hasSLO},
		{"alert", "Has an alert rule", hasAlert},
	}
	pass := 0
	for _, c := range checks {
		if c.Pass {
			pass++
		}
	}
	return checks, pass * 100 / len(checks)
}

const catalogCols = `service, description, team, owner, tier, lifecycle, oncall, runbook_url, repo_url, chat, language, tags, updated_by, updated_at`

func scanCatalog(row pgx.Row) (CatalogEntry, error) {
	var e CatalogEntry
	err := row.Scan(&e.Service, &e.Description, &e.Team, &e.Owner, &e.Tier, &e.Lifecycle, &e.Oncall, &e.RunbookURL, &e.RepoURL, &e.Chat,
		&e.Language, &e.Tags, &e.UpdatedBy, &e.UpdatedAt)
	if e.Tags == nil {
		e.Tags = []string{}
	}
	return e, err
}

// seenServices are the services with calls in the last 24 hours (APM),
// empty when APM is off or the metrics store does not answer.
func (s *Server) seenServices(ctx context.Context, sess Session) map[string]bool {
	out := map[string]bool{}
	if !s.moduleOn(ctx, sess, features.APM) {
		return out
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	res, err := s.query(ctx, sess.TenantID, "count by ("+lService+") (sum_over_time(oop_red_calls_total{"+serverSel+"}[24h]))", time.Now(), 24*time.Hour, 0)
	if err != nil {
		return out
	}
	for _, smp := range res {
		if n := smp.Metric[lService]; n != "" {
			out[n] = true
		}
	}
	return out
}

// coverage reads which services have an SLO and an alert rule.
func (s *Server) coverage(ctx context.Context, tenant string) (slo, alert map[string]bool, err error) {
	slo, alert = map[string]bool{}, map[string]bool{}
	rows, err := s.store.DB.Query(ctx, `SELECT service, 's' FROM slos WHERE tenant_id = $1
		UNION SELECT config->>'service', 'a' FROM alert_rules WHERE tenant_id = $1 AND config->>'service' IS NOT NULL`, tenant)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var svc, kind string
		if err := rows.Scan(&svc, &kind); err != nil {
			return nil, nil, err
		}
		if kind == "s" {
			slo[svc] = true
		} else {
			alert[svc] = true
		}
	}
	return slo, alert, rows.Err()
}

func (s *Server) catalogList(w http.ResponseWriter, r *http.Request, sess Session) {
	rows, err := s.store.DB.Query(r.Context(), `SELECT `+catalogCols+` FROM service_catalog WHERE tenant_id = $1`, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	entries := map[string]CatalogEntry{}
	for rows.Next() {
		e, err := scanCatalog(rows)
		if err != nil {
			rows.Close()
			s.internalError(w, err)
			return
		}
		entries[e.Service] = e
	}
	rows.Close()
	seen := s.seenServices(r.Context(), sess)
	for svc := range seen {
		if _, ok := entries[svc]; !ok {
			entries[svc] = CatalogEntry{Service: svc, Tags: []string{}}
		}
	}
	slo, alert, err := s.coverage(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := []map[string]any{}
	teams := map[string]int{}
	total := 0
	for _, e := range entries {
		checks, score := scorecard(e, slo[e.Service], alert[e.Service], seen[e.Service])
		total += score
		if e.Team != "" {
			teams[e.Team]++
		}
		out = append(out, map[string]any{"entry": e, "seen": seen[e.Service], "documented": !e.UpdatedAt.IsZero(), "score": score, "checks": checks})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i]["entry"].(CatalogEntry).Service < out[j]["entry"].(CatalogEntry).Service
	})
	avg := 0
	if len(out) > 0 {
		avg = total / len(out)
	}
	writeJSON(w, http.StatusOK, map[string]any{"services": out, "teams": teams, "average_score": avg})
}

func (s *Server) catalogGet(w http.ResponseWriter, r *http.Request, sess Session) {
	name := r.PathValue("service")
	e, err := scanCatalog(s.store.DB.QueryRow(r.Context(), `SELECT `+catalogCols+` FROM service_catalog WHERE tenant_id = $1 AND service = $2`, sess.TenantID, name))
	seen := s.seenServices(r.Context(), sess)
	if errors.Is(err, pgx.ErrNoRows) {
		if !seen[name] {
			writeError(w, http.StatusNotFound, "service not in the catalog")
			return
		}
		e, err = CatalogEntry{Service: name, Tags: []string{}}, nil
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	slo, alert, err := s.coverage(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	checks, score := scorecard(e, slo[name], alert[name], seen[name])
	writeJSON(w, http.StatusOK, map[string]any{"entry": e, "seen": seen[name], "documented": !e.UpdatedAt.IsZero(), "score": score, "checks": checks})
}

func (s *Server) catalogPut(w http.ResponseWriter, r *http.Request, sess Session) {
	var e CatalogEntry
	if err := readJSON(r, &e); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	e.Service = strings.TrimSpace(r.PathValue("service"))
	if err := e.validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var n int
	if err := s.store.DB.QueryRow(r.Context(), `SELECT count(*) FROM service_catalog WHERE tenant_id = $1`, sess.TenantID).Scan(&n); err != nil {
		s.internalError(w, err)
		return
	}
	_, err := s.store.DB.Exec(r.Context(), `INSERT INTO service_catalog (tenant_id, service, description, team, owner, tier, lifecycle, oncall, runbook_url, repo_url, chat, language, tags, updated_by)
		SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
		WHERE $15 < 2000 OR EXISTS (SELECT 1 FROM service_catalog WHERE tenant_id = $1 AND service = $2)
		ON CONFLICT (tenant_id, service) DO UPDATE SET description = EXCLUDED.description, team = EXCLUDED.team, owner = EXCLUDED.owner,
		tier = EXCLUDED.tier, lifecycle = EXCLUDED.lifecycle, oncall = EXCLUDED.oncall, runbook_url = EXCLUDED.runbook_url,
		repo_url = EXCLUDED.repo_url, chat = EXCLUDED.chat, language = EXCLUDED.language, tags = EXCLUDED.tags,
		updated_by = EXCLUDED.updated_by, updated_at = now()`,
		sess.TenantID, e.Service, e.Description, e.Team, e.Owner, e.Tier, e.Lifecycle, e.Oncall, e.RunbookURL, e.RepoURL, e.Chat, e.Language, e.Tags, sess.Username, n)
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.catalogGet(w, r, sess)
}

func (s *Server) catalogDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	tag, err := s.store.DB.Exec(r.Context(), `DELETE FROM service_catalog WHERE tenant_id = $1 AND service = $2`, sess.TenantID, r.PathValue("service"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "service not in the catalog")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) catalogRoutes(rt routes) {
	rt.authed("GET /api/catalog", s.catalogList)
	rt.authed("GET /api/catalog/{service}", s.catalogGet)
	rt.authed("PUT /api/catalog/{service}", s.catalogPut)
	rt.authed("DELETE /api/catalog/{service}", s.catalogDelete)
}
