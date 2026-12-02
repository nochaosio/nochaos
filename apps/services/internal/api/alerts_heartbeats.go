package api

import (
	"net/http"
	"regexp"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
)

// Ping tokens as the migration mints them: the URL is the whole credential.
var heartbeatToken = regexp.MustCompile(`^hb_[0-9a-f]{32,64}$`)

func (s *Server) heartbeatStore() *alerts.HeartbeatStore {
	return &alerts.HeartbeatStore{DB: s.store.DB}
}

// heartbeatPing records a ping on a heartbeat rule. The token in the URL is
// the credential (ping-only), so jobs and crons need no API key, no body and
// no content-type; GET eases curl in restrictive schedulers.
func (s *Server) heartbeatPing(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	if !heartbeatToken.MatchString(token) {
		writeError(w, http.StatusNotFound, "unknown heartbeat token")
		return
	}
	// Per-IP: the token lookup is the authentication, so the limiter must
	// hold before it.
	if !s.allow(r.Context(), "heartbeat-ping", s.clientIP(r), 600, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "too many pings; slow down")
		return
	}
	_, found, err := s.heartbeatStore().Ping(r.Context(), token)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "unknown heartbeat token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// heartbeatsList returns the tenant's heartbeat rules with their ping side
// (token and last ping), for the Heartbeats page.
func (s *Server) heartbeatsList(w http.ResponseWriter, r *http.Request, sess Session) {
	views, err := s.alertStore().List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	pings, err := s.heartbeatStore().List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	byRule := map[string]alerts.Row{}
	for _, p := range pings {
		byRule[p.RuleID] = p
	}
	type item struct {
		alerts.View
		Token      *string    `json:"token"`
		LastPingAt *time.Time `json:"last_ping_at"`
	}
	out := []item{}
	for _, v := range views {
		if v.Kind != alerts.KindHeartbeat {
			continue
		}
		it := item{View: v}
		if p, ok := byRule[v.ID]; ok {
			it.Token, it.LastPingAt = &p.Token, p.LastPingAt
			if sess.ReadOnly {
				it.Token = nil // a shared account's ping URLs stay private
			}
		}
		out = append(out, it)
	}
	writeJSON(w, http.StatusOK, out)
}
