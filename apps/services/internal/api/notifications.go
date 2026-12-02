package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nochaosio/nochaos/apps/services/internal/notify"
)

// notificationsRoutes: where alerts are sent (docs/notifications.md). Reading
// is open to members; creating, changing, deleting and testing need admin
// (the webhook URL is a credential of the account's Slack or Discord).
func (s *Server) notificationsRoutes(rt routes) {
	rt.authed("GET /api/notification-channels", s.channelsList)
	rt.authed("POST /api/notification-channels", s.channelCreate)
	rt.authed("PUT /api/notification-channels/{id}", s.channelUpdate)
	rt.authed("DELETE /api/notification-channels/{id}", s.channelDelete)
	rt.authed("POST /api/notification-channels/{id}/test", s.channelTest)
}

func (s *Server) notifyStore() *notify.Store {
	return &notify.Store{DB: s.store.DB, Cipher: s.cfg.NotifyCipher}
}

type channelInput struct {
	Kind        notify.Kind `json:"kind"`
	Name        string      `json:"name"`
	URL         string      `json:"url"`
	MinSeverity string      `json:"min_severity"`
	Environment string      `json:"environment"`
	Enabled     *bool       `json:"enabled"`
}

// validate checks the input; creating requires the URL, updating may keep it.
func (in *channelInput) validate(creating bool) (notify.Channel, string, error) {
	c := notify.Channel{Kind: in.Kind, Name: strings.TrimSpace(in.Name), MinSeverity: in.MinSeverity, Environment: strings.TrimSpace(in.Environment), Enabled: true}
	if in.Enabled != nil {
		c.Enabled = *in.Enabled
	}
	if c.MinSeverity == "" {
		c.MinSeverity = "info"
	}
	if c.Name == "" || utf8.RuneCountInString(c.Name) > 100 {
		return c, "", errors.New("name is required, at most 100 characters")
	}
	if !notify.ValidSeverity(c.MinSeverity) {
		return c, "", errors.New("min_severity must be info, warning or critical")
	}
	if len(c.Environment) > 100 {
		return c, "", errors.New("environment is at most 100 characters")
	}
	if !creating && in.URL == "" {
		return c, "", nil
	}
	if in.URL == "" {
		return c, "", errors.New("url is required")
	}
	u, err := notify.ValidateURL(c.Kind, in.URL)
	return c, u, err
}

func (s *Server) channelError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, notify.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, notify.ErrDuplicate), errors.Is(err, notify.ErrTooMany):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, notify.ErrNoKey):
		writeError(w, http.StatusServiceUnavailable, err.Error())
	default:
		s.internalError(w, err)
	}
}

func (s *Server) channelsList(w http.ResponseWriter, r *http.Request, sess Session) {
	out, err := s.notifyStore().List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) channelCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var in channelInput
	if err := readJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	c, webhook, err := in.validate(true)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if c.Kind == notify.Email && notify.Mailer == nil {
		writeError(w, http.StatusServiceUnavailable, notify.ErrNoMailer.Error())
		return
	}
	ctx := s.auditCtx(r, sess, "notification_channel.create", auditTarget{Type: "notification_channel", Label: c.Name}, channelDetails(c, false))
	if err := s.notifyStore().Create(ctx, sess.TenantID, &c, webhook); err != nil {
		s.channelError(w, err)
		return
	}
	s.auditFlush(ctx)
	s.log.Info("notification channel created", "tenant", sess.TenantID, "channel", c.ID, "kind", c.Kind)
	writeJSON(w, http.StatusCreated, c)
}

func (s *Server) channelUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.notifyStore()
	cur, err := st.Get(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.channelError(w, err)
		return
	}
	var in channelInput
	if err := readJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	in.Kind = cur.Kind // fixed at creation
	c, webhook, err := in.validate(false)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	c.ID = cur.ID
	if err := st.Update(r.Context(), sess.TenantID, &c, webhook); err != nil {
		s.channelError(w, err)
		return
	}
	s.audit(r, sess, "notification_channel.update", auditTarget{Type: "notification_channel", ID: c.ID, Label: c.Name}, channelDetails(c, webhook != ""))
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) channelDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	if err := s.notifyStore().Delete(r.Context(), sess.TenantID, r.PathValue("id")); err != nil {
		s.channelError(w, err)
		return
	}
	s.audit(r, sess, "notification_channel.delete", auditTarget{Type: "notification_channel", ID: r.PathValue("id")}, nil)
	w.WriteHeader(http.StatusNoContent)
}

// channelTest sends a sample message now and reports the provider's answer.
// emailTestEvery: one test e-mail per channel per minute, so the button cannot
// turn the platform's relay into a way to mail strangers in bulk.
const emailTestEvery = time.Minute

func (s *Server) channelTest(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.notifyStore()
	if c, err := st.Get(r.Context(), sess.TenantID, r.PathValue("id")); err == nil && c.Kind == notify.Email {
		last := c.LastSentAt
		if c.LastErrorAt != nil && (last == nil || c.LastErrorAt.After(*last)) {
			last = c.LastErrorAt
		}
		if last != nil && time.Since(*last) < emailTestEvery {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "a test e-mail was sent less than a minute ago; wait a moment before sending another")
			return
		}
	}
	kind, webhook, err := st.Webhook(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.channelError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	sendErr := notify.Send(ctx, kind, webhook, notify.Event{Transition: "test", Severity: "info", At: time.Now()})
	if err := st.Record(r.Context(), sess.TenantID, r.PathValue("id"), sendErr); err != nil {
		s.log.Warn("record channel test", "err", err)
	}
	if sendErr != nil {
		s.m.Inc("oop_notifications_total", "outcome", "test_failed", "kind", string(kind))
		// 422, not 502: Cloudflare replaces a 502's body, and the provider's
		// answer ("slack answered 404: no_team") is what the person needs.
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"ok": false, "error": sendErr.Error()})
		return
	}
	s.m.Inc("oop_notifications_total", "outcome", "test_sent", "kind", string(kind))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// channelDetails is what the audit log keeps of a channel: never its URL or
// address, only whether it changed.
func channelDetails(c notify.Channel, urlChanged bool) map[string]any {
	return map[string]any{"kind": string(c.Kind), "min_severity": c.MinSeverity, "environment": c.Environment,
		"enabled": c.Enabled, "destination_changed": urlChanged}
}
