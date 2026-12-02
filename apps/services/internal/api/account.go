package api

import (
	"errors"
	"net/http"

	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func (s *Server) me(w http.ResponseWriter, r *http.Request, sess Session) {
	ctx := r.Context()
	u, err := s.store.UserByID(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	t, err := s.store.Tenant(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ingestURL := s.cfg.IngestURL
	accounts, err := s.store.Accounts(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	// Second factor (auth_mfa.go): the portal sends a member to enrol when
	// the account requires it and they have none.
	mfaOn, err := s.store.MFAEnabled(ctx, sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	mfaRequired := false
	if !u.ReadOnly && !sess.MCP {
		if mfaRequired, err = s.store.RequireMFA(ctx, t.ID); err != nil {
			s.internalError(w, err)
			return
		}
	}
	// Both editions describe what the organization may use in "limits";
	// API extensions add their own fields (extension.Registrar.Me).
	out := map[string]any{
		"edition": s.cfg.Edition.String(),
		"limits":  limitsView(s.quota(ctx, t)),
		"mfa":     map[string]bool{"enabled": mfaOn, "required": mfaRequired, "enrolment_required": mfaRequired && !mfaOn},
		"user": map[string]any{"email": u.Email, "username": u.Username, "email_verified": u.EmailVerified, "read_only": u.ReadOnly,
			"must_change_password": u.MustChangePassword},
		"tenant":         t,
		"role":           sess.Role,
		"accounts":       accounts,
		"namespace":      ids.Namespace(t.ID),
		"ingest_url":     ingestURL,
		"modules":        moduleState(s.modules(ctx, sess)),
		"access_profile": meProfile(s.profileOf(ctx, sess)),
		// What this installation can do at all: channels and second factors
		// need NOTIFY_KEY, so the portal says so before a form fails.
		"platform": map[string]bool{"notifications": s.cfg.NotifyCipher != nil},
	}
	if err := s.meFields(ctx, sess, out); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) listTokens(w http.ResponseWriter, r *http.Request, sess Session) {
	toks, err := s.store.Tokens(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if toks == nil {
		toks = []store.Token{}
	}
	writeJSON(w, http.StatusOK, toks)
}

func (s *Server) createToken(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Environment string `json:"environment"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Environment == "" {
		writeError(w, http.StatusBadRequest, "environment is required: every API key is scoped to one environment")
		return
	}
	ctx := s.auditCtx(r, sess, "api_key.create", auditTarget{Type: "api_key", Label: req.Environment}, map[string]any{"environment": req.Environment})
	tok, plain, err := s.store.CreateToken(ctx, sess.TenantID, req.Environment)
	switch {
	case errors.Is(err, store.ErrEnvUnknown):
		writeError(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, store.ErrTokenLimit):
		writeError(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, store.ErrTenantInactive):
		writeError(w, http.StatusForbidden, err.Error())
		return
	case err != nil:
		s.internalError(w, err)
		return
	}
	s.auditFlush(ctx)
	if err := s.state.PutToken(r.Context(), tok.Hash, sess.TenantID, tok.Environment); err != nil {
		s.log.Warn("redis put token", "err", err)
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "plain": plain})
}

func (s *Server) revokeToken(w http.ResponseWriter, r *http.Request, sess Session) {
	hash, err := s.store.RevokeToken(r.Context(), sess.TenantID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "token not found or already revoked")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	// Pub/sub reaches every authz replica right away
	// (docs/architecture.md#authentication-and-tenant-injection).
	if err := s.state.RevokeToken(r.Context(), hash); err != nil {
		s.log.Error("redis revoke token; reconcile will retry", "err", err)
	}
	s.audit(r, sess, "api_key.revoke", auditTarget{Type: "api_key", ID: r.PathValue("id")}, nil)
	s.m.Inc("oop_api_tokens_revoked_total")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listEnvironments(w http.ResponseWriter, r *http.Request, sess Session) {
	envs, err := s.store.Environments(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, envs)
}

func (s *Server) createEnvironment(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Name string `json:"name"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	err := s.store.CreateEnvironment(r.Context(), sess.TenantID, req.Name)
	switch {
	case errors.Is(err, store.ErrEnvInvalid):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrEnvLimit):
		writeError(w, http.StatusConflict, err.Error()+": upgrade to create more")
	case errors.Is(err, store.ErrDuplicate):
		writeError(w, http.StatusConflict, "an environment with this name already exists")
	case err != nil:
		s.internalError(w, err)
	default:
		s.audit(r, sess, "environment.create", auditTarget{Type: "environment", ID: req.Name, Label: req.Name}, nil)
		writeJSON(w, http.StatusCreated, map[string]string{"name": req.Name})
	}
}

func (s *Server) deleteEnvironment(w http.ResponseWriter, r *http.Request, sess Session) {
	err := s.store.DeleteEnvironment(r.Context(), sess.TenantID, r.PathValue("name"))
	switch {
	case errors.Is(err, store.ErrEnvInUse), errors.Is(err, store.ErrEnvLast):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrEnvUnknown):
		writeError(w, http.StatusNotFound, err.Error())
	case err != nil:
		s.internalError(w, err)
	default:
		s.audit(r, sess, "environment.delete", auditTarget{Type: "environment", ID: r.PathValue("name"), Label: r.PathValue("name")}, nil)
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) setEvents(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.SetEvents(r.Context(), sess.TenantID, req.Enabled); err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "account.events_set", auditTarget{Type: "account", ID: sess.TenantID}, map[string]any{"enabled": req.Enabled})
	// Disabling stops ingestion at once; enabling waits for ClickHouse
	// (the activation loop flips the flag once the events component is healthy).
	if !req.Enabled {
		_ = s.state.SetEvents(r.Context(), sess.TenantID, false)
	}
	w.WriteHeader(http.StatusNoContent)
}

// meProfile is the member's access profile for the portal, or nil.
func meProfile(name string, perms map[string]string, ok bool) any {
	if !ok {
		return nil
	}
	return map[string]any{"name": name, "permissions": perms}
}
