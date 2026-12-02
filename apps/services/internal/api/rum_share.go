package api

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func (s *Server) shareCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		ExpiresIn string `json:"expires_in"` // Go duration, "168h" by default
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	ttl := 7 * 24 * time.Hour
	if req.ExpiresIn != "" {
		d, err := time.ParseDuration(req.ExpiresIn)
		if err != nil || d <= 0 || d > rumstore.MaxShareTTL {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("expires_in must be a positive duration up to %s", rumstore.MaxShareTTL))
			return
		}
		ttl = d
	}
	m, ok := s.loadSession(w, r, sess.TenantID, r.PathValue("id"))
	if !ok {
		return
	}
	if !m.Replay {
		writeError(w, http.StatusBadRequest, "this session has no recording to share")
		return
	}
	link, err := s.rum.CreateShare(r.Context(), sess.TenantID, m.SessionID, sess.UserID, ttl)
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.log.Info("session shared", "tenant", sess.TenantID, "session", m.SessionID, "expires", link.ExpiresAt)
	writeJSON(w, http.StatusCreated, map[string]any{"link": link, "url": s.cfg.PublicURL + "/share/" + link.Token})
}

func (s *Server) shareList(w http.ResponseWriter, r *http.Request, sess Session) {
	if _, ok := s.loadSession(w, r, sess.TenantID, r.PathValue("id")); !ok {
		return
	}
	links, err := s.rum.ListShares(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, links)
}

func (s *Server) shareRevoke(w http.ResponseWriter, r *http.Request, sess Session) {
	err := s.rum.RevokeShare(r.Context(), sess.TenantID, r.PathValue("link"))
	if errors.Is(err, rumstore.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share link not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// resolveShare exchanges a public token for the session; a public viewer
// gets the replay, not the audience: identity is stripped.
func (s *Server) resolveShare(w http.ResponseWriter, r *http.Request) (*rum.Session, bool) {
	tenant, id, err := s.rum.ResolveShare(r.Context(), r.PathValue("token"))
	if err != nil {
		writeError(w, http.StatusNotFound, "this link is invalid or has expired")
		return nil, false
	}
	account, err := s.store.Tenant(r.Context(), tenant)
	if err != nil || account.Status == store.StatusSuspended || account.Status == store.StatusDeleted {
		writeError(w, http.StatusNotFound, "this link is invalid or has expired")
		return nil, false
	}
	m, err := s.rum.Get(r.Context(), tenant, id)
	if err != nil {
		writeError(w, http.StatusNotFound, "this link is invalid or has expired")
		return nil, false
	}
	m.User = rum.User{Anonymous: true}
	m.Client.UserAgent = ""
	m.Attributes = nil
	return m, true
}

func (s *Server) publicSession(w http.ResponseWriter, r *http.Request) {
	m, ok := s.resolveShare(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) publicSessionEvents(w http.ResponseWriter, r *http.Request) {
	m, ok := s.resolveShare(w, r)
	if !ok {
		return
	}
	s.streamEvents(w, r, m)
}
