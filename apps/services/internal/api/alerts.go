package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// In-platform alerting (docs/decisions.md D25). Rules are always read and written
// with the session tenant; the alerter service evaluates them.

type alertSummary struct {
	Total    int                  `json:"total"`
	ByState  map[alerts.State]int `json:"by_state"`
	Firing   []alerts.View        `json:"firing"`
	Recent   []alerts.Transition  `json:"recent"`
	Disabled int                  `json:"disabled"`
}

func (s *Server) alertStore() *alerts.Store {
	return &alerts.Store{DB: s.store.DB, Limits: s.cfg.Limits}
}

func (s *Server) alertError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, alerts.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, alerts.ErrLimit):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, alerts.ErrUnknownEnv):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		var v alerts.ValidationError
		if errors.As(err, &v) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		s.internalError(w, err)
	}
}

func (s *Server) alertsList(w http.ResponseWriter, r *http.Request, sess Session) {
	out, err := s.alertStore().List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) alertGet(w http.ResponseWriter, r *http.Request, sess Session) {
	v, err := s.alertStore().Get(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.alertError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// decodeRule reads a rule body; id and tenant never come from the body.
func decodeRule(r *http.Request, sess Session) (*alerts.Rule, error) {
	// The portal sends back what it read, so view-only fields are accepted and ignored.
	var body struct {
		alerts.Rule
		Status json.RawMessage `json:"status"`
	}
	if err := readJSON(r, &body); err != nil {
		return nil, alerts.ValidationError{Msg: "invalid JSON body"}
	}
	rule := body.Rule
	rule.ID = ""
	rule.TenantID = sess.TenantID
	return &rule, nil
}

// alertEvaluator evaluates rules for the session tenant from the API.
func (s *Server) alertEvaluator() *alerts.Evaluator {
	return &alerts.Evaluator{HTTP: s.client, URL: func(c backends.Component, t string) string { return s.backendURL(c.Name, t) }, RUM: s.rum, HB: &alerts.HeartbeatStore{DB: s.store.DB}, Probes: s.probeStore(), LLMPrices: s.llmStore().Catalog, SLO: &SLOAlerts{DB: s.store.DB}}
}

// checkRuleQuery validates a rule and, for metrics and logs rules, runs its
// query once so the backend's parse error answers 400 (alerts.CheckQuery).
func (s *Server) checkRuleQuery(ctx context.Context, rule *alerts.Rule) error {
	if err := rule.Validate(); err != nil {
		return err
	}
	return s.alertEvaluator().CheckQuery(ctx, rule)
}

func (s *Server) alertCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	rule, err := decodeRule(r, sess)
	ctx := r.Context()
	if err == nil {
		err = s.checkRuleQuery(ctx, rule)
	}
	if err == nil {
		ctx = s.auditCtx(r, sess, "alert_rule.create", auditTarget{Type: "alert_rule", Label: rule.Name}, ruleDetails(rule))
		err = s.alertStore().Create(ctx, rule)
	}
	if err != nil {
		s.alertError(w, err)
		return
	}
	s.auditFlush(ctx)
	s.log.Info("alert rule created", "tenant", sess.TenantID, "rule", rule.ID, "kind", rule.Kind)
	rule.ShowDefaults()
	writeJSON(w, http.StatusCreated, rule)
}

func (s *Server) alertUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	rule, err := decodeRule(r, sess)
	ctx := r.Context()
	if err == nil {
		err = s.checkRuleQuery(ctx, rule)
	}
	if err == nil {
		rule.ID = r.PathValue("id")
		ctx = s.auditCtx(r, sess, "alert_rule.update", auditTarget{Type: "alert_rule", ID: rule.ID, Label: rule.Name}, ruleDetails(rule))
		err = s.alertStore().Update(ctx, rule)
	}
	if err != nil {
		s.alertError(w, err)
		return
	}
	s.auditFlush(ctx)
	rule.ShowDefaults()
	writeJSON(w, http.StatusOK, rule)
}

func (s *Server) alertDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	if err := s.alertStore().Delete(r.Context(), sess.TenantID, r.PathValue("id")); err != nil {
		s.alertError(w, err)
		return
	}
	s.audit(r, sess, "alert_rule.delete", auditTarget{Type: "alert_rule", ID: r.PathValue("id")}, nil)
	w.WriteHeader(http.StatusNoContent)
}

// deleteWatchingRules removes, inside tx, the alert rules of kind (probe or
// slo) that watch ref, with one alert_rule.delete audit row each, and
// writes the deletion of the object itself (action, such as probe.delete)
// with the count. Used by probeDelete and sloDelete so the object and its
// rules go together or not at all.
func (s *Server) deleteWatchingRules(r *http.Request, sess Session, tx pgx.Tx, kind alerts.Kind, ref, action string) ([]alerts.RuleRef, error) {
	ctx := r.Context()
	removed, err := alerts.DeleteRulesFor(ctx, tx, sess.TenantID, kind, ref)
	if err != nil {
		return nil, err
	}
	refKey := string(kind) + "_id"
	for _, rr := range removed {
		ev := s.auditEvent(r, sess, "alert_rule.delete", auditTarget{Type: "alert_rule", ID: rr.ID, Label: rr.Name},
			map[string]any{"kind": string(kind), "reason": string(kind) + " deleted", refKey: ref})
		if err := audit.Write(ctx, tx, ev); err != nil {
			return nil, err
		}
	}
	ev := s.auditEvent(r, sess, action, auditTarget{Type: string(kind), ID: ref}, map[string]any{"alert_rules_deleted": len(removed)})
	if err := audit.Write(ctx, tx, ev); err != nil {
		return nil, err
	}
	return removed, nil
}

// alertMute holds back a rule's notifications: {"minutes": 60} or {"until": RFC 3339}, at most 30 days.
func (s *Server) alertMute(w http.ResponseWriter, r *http.Request, sess Session) {
	var in struct {
		Minutes int        `json:"minutes"`
		Until   *time.Time `json:"until"`
	}
	if err := readJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	now := time.Now()
	until := now.Add(time.Duration(in.Minutes) * time.Minute)
	if in.Until != nil {
		until = *in.Until
	}
	if !until.After(now) || until.Sub(now) > alerts.MaxMute {
		writeError(w, http.StatusBadRequest, "mute for 1 minute up to 30 days: minutes between 1 and 43200, or until a future time")
		return
	}
	until = until.UTC().Truncate(time.Second)
	if err := s.alertStore().Mute(r.Context(), sess.TenantID, r.PathValue("id"), &until); err != nil {
		s.alertError(w, err)
		return
	}
	s.log.Info("alert muted", "tenant", sess.TenantID, "rule", r.PathValue("id"), "until", until)
	writeJSON(w, http.StatusOK, map[string]any{"muted_until": until})
}

func (s *Server) alertUnmute(w http.ResponseWriter, r *http.Request, sess Session) {
	if err := s.alertStore().Mute(r.Context(), sess.TenantID, r.PathValue("id"), nil); err != nil {
		s.alertError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"muted_until": nil})
}

func (s *Server) alertHistory(w http.ResponseWriter, r *http.Request, sess Session) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	out, err := s.alertStore().History(r.Context(), sess.TenantID, r.PathValue("id"), limit)
	if err != nil {
		s.alertError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) alertSummary(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.alertStore()
	views, err := st.List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	recent, err := st.History(r.Context(), sess.TenantID, "", 20)
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := alertSummary{Total: len(views), ByState: map[alerts.State]int{}, Firing: []alerts.View{}, Recent: recent}
	for _, v := range views {
		if !v.Enabled {
			out.Disabled++
			continue
		}
		state := alerts.State("unknown")
		if v.Status != nil {
			state = v.Status.State
		}
		out.ByState[state]++
		if state == alerts.Firing {
			out.Firing = append(out.Firing, v)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// alertPreview evaluates a rule once without saving it, against the session
// tenant only. It is read-only, so a viewer may use it.
func (s *Server) alertPreview(w http.ResponseWriter, r *http.Request, sess Session) {
	rule, err := decodeRule(r, sess)
	if err == nil {
		err = rule.Validate()
	}
	if err != nil {
		s.alertError(w, err)
		return
	}
	ev := s.alertEvaluator()
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	res := ev.Evaluate(ctx, rule)
	out := map[string]any{"has_data": res.HasData, "value": res.Value, "breached": res.HasData && res.Err == nil && rule.Breached(res.Value)}
	if res.Err != nil {
		out["error"] = res.Err.Error()
	}
	if rule.Kind == alerts.KindAPM {
		out["query"] = alerts.APMQuery(rule)
	}
	writeJSON(w, http.StatusOK, out)
}

// ruleDetails is what the audit log keeps of a rule: its shape, not its config.
func ruleDetails(r *alerts.Rule) map[string]any {
	return map[string]any{"kind": string(r.Kind), "severity": r.Severity, "environment": r.Environment,
		"enabled": r.Enabled, "op": r.Op, "threshold": r.Threshold, "window_s": r.WindowS, "for_s": r.ForS,
		"notify_on": r.NotifyOn, "renotify_every_s": r.RenotifyEveryS, "channel_ids": r.ChannelIDs}
}
