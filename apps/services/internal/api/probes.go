package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Synthetic probes (docs/synthetics.md): CRUD of probes and custom modules,
// the list and detail figures, and "Test", which asks the prober to check a
// target once. The API never dials a target itself: only cmd/prober does.

func (s *Server) probeStore() *probes.Store {
	return &probes.Store{DB: s.store.DB, Quotas: s.cfg.Limits}
}

func (s *Server) probeError(w http.ResponseWriter, err error) {
	var v probes.ValidationError
	switch {
	case errors.Is(err, probes.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, probes.ErrLimit):
		writeError(w, http.StatusConflict, err.Error())
	case errors.As(err, &v):
		writeError(w, http.StatusBadRequest, v.Msg)
	default:
		s.internalError(w, err)
	}
}

// msgModuleTargetsAdminOnly: a member points a target at a module that sends a
// stored secret (bearer token, basic auth password, API key header). The
// target is free, so a member could send an admin's secret to their own host.
const msgModuleTargetsAdminOnly = "module %q sends stored credentials: only an admin can choose the targets it is sent to"

// credentialsDenied answers 403 and returns true when a non-admin session
// would send module m's stored credentials to a target of their choosing.
func credentialsDenied(w http.ResponseWriter, sess Session, m probes.Module) bool {
	if !m.HasCredentials() || store.RoleAtLeast(sess.Role, store.RoleAdmin) {
		return false
	}
	writeError(w, http.StatusForbidden, fmt.Sprintf(msgModuleTargetsAdminOnly, m.Name))
	return true
}

// probeModuleDenied is credentialsDenied for the module a probe names. A
// module that does not exist is left to the probe's own validation.
func (s *Server) probeModuleDenied(w http.ResponseWriter, r *http.Request, sess Session, name string) bool {
	m, err := s.probeStore().Module(r.Context(), sess.TenantID, name)
	if err != nil {
		return false
	}
	return credentialsDenied(w, sess, m)
}

// probeItem is a probe with its list figures.
type probeItem struct {
	probes.Probe
	Prober  probes.Prober   `json:"prober"`
	Summary *probes.Summary `json:"summary"`
}

func (s *Server) probesList(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.probeStore()
	list, err := st.List(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	sums, err := st.Summaries(r.Context(), sess.TenantID, 60)
	if err != nil {
		s.internalError(w, err)
		return
	}
	mods, err := st.Modules(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	prober := map[string]probes.Prober{}
	for _, m := range mods {
		prober[m.Name] = m.Prober
	}
	lim, err := st.Limits(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := make([]probeItem, 0, len(list))
	for _, p := range list {
		sm := sums[p.ID]
		if sm == nil {
			sm = &probes.Summary{Recent: []probes.Tick{}}
		}
		out = append(out, probeItem{Probe: p, Prober: prober[p.Module], Summary: sm})
	}
	writeJSON(w, http.StatusOK, map[string]any{"probes": out, "limits": lim, "used": len(list)})
}

// decodeProbe reads a probe. enabled is nil when the body leaves it out:
// a new probe then runs, an edited one keeps its state (a client sending
// only the fields it changes must not pause the probe).
func decodeProbe(r *http.Request, sess Session) (*probes.Probe, *bool, error) {
	var body struct {
		probes.Probe
		Enabled *bool `json:"enabled"`
	}
	if err := readJSON(r, &body); err != nil {
		return nil, nil, probes.ValidationError{Msg: "invalid JSON body"}
	}
	p := body.Probe
	p.ID, p.TenantID = "", sess.TenantID
	if body.Enabled != nil {
		p.Enabled = *body.Enabled
	}
	return &p, body.Enabled, nil
}

func (s *Server) probeCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	p, enabled, err := decodeProbe(r, sess)
	if err == nil && enabled == nil {
		p.Enabled = true
	}
	if err == nil && s.probeModuleDenied(w, r, sess, p.Module) {
		return
	}
	if err == nil {
		err = s.probeStore().Create(r.Context(), p)
	}
	if err != nil {
		s.probeError(w, err)
		return
	}
	s.log.Info("probe created", "tenant", sess.TenantID, "probe", p.ID, "module", p.Module)
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) probeUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	p, enabled, err := decodeProbe(r, sess)
	if err == nil {
		p.ID = r.PathValue("id")
		if enabled == nil {
			var prev probes.Probe
			if prev, err = s.probeStore().Get(r.Context(), sess.TenantID, p.ID); err == nil {
				p.Enabled = prev.Enabled
			}
		}
	}
	if err == nil && s.probeModuleDenied(w, r, sess, p.Module) {
		return
	}
	if err == nil {
		err = s.probeStore().Update(r.Context(), p)
	}
	if err != nil {
		s.probeError(w, err)
		return
	}
	out, err := s.probeStore().Get(r.Context(), sess.TenantID, p.ID)
	if err != nil {
		s.probeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// probeDelete deletes the probe and, in the same transaction, the alert
// rules that watch it ("Alert me after" and any other probe rule on it).
// X-Alert-Rules-Deleted tells how many went with it.
func (s *Server) probeDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	var removed []alerts.RuleRef
	err := s.probeStore().DeleteWith(r.Context(), sess.TenantID, id, func(tx pgx.Tx) error {
		var err error
		removed, err = s.deleteWatchingRules(r, sess, tx, alerts.KindProbe, id, "probe.delete")
		return err
	})
	if err != nil {
		s.probeError(w, err)
		return
	}
	if len(removed) > 0 {
		s.log.Info("probe deleted with its alert rules", "tenant", sess.TenantID, "probe", id, "rules", len(removed))
	}
	w.Header().Set("X-Alert-Rules-Deleted", strconv.Itoa(len(removed)))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) probePause(w http.ResponseWriter, r *http.Request, sess Session) {
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if err := readJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if err := s.probeStore().SetEnabled(r.Context(), sess.TenantID, r.PathValue("id"), body.Enabled); err != nil {
		s.probeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// probeRange reads range=1h|6h|24h|7d|30d, or start and end in unix
// seconds, capped at 31 days back (the retention).
func probeRange(r *http.Request) (time.Time, time.Time, error) {
	q := r.URL.Query()
	now := time.Now()
	if a, b := q.Get("start"), q.Get("end"); a != "" || b != "" {
		from, err1 := strconv.ParseInt(a, 10, 64)
		to, err2 := strconv.ParseInt(b, 10, 64)
		if err1 != nil || err2 != nil || to <= from {
			return time.Time{}, time.Time{}, probes.ValidationError{Msg: "start and end must be unix seconds with start < end"}
		}
		f, t := time.Unix(from, 0), time.Unix(to, 0)
		if t.After(now) {
			t = now
		}
		if f.Before(now.Add(-31 * 24 * time.Hour)) {
			f = now.Add(-31 * 24 * time.Hour)
		}
		if !f.Before(t) {
			return time.Time{}, time.Time{}, probes.ValidationError{Msg: "range is outside the retention"}
		}
		return f, t, nil
	}
	spans := map[string]time.Duration{"1h": time.Hour, "6h": 6 * time.Hour, "24h": 24 * time.Hour, "7d": 7 * 24 * time.Hour, "30d": 30 * 24 * time.Hour}
	rng := q.Get("range")
	if rng == "" {
		rng = "24h"
	}
	d, ok := spans[rng]
	if !ok {
		return time.Time{}, time.Time{}, probes.ValidationError{Msg: "range must be 1h, 6h, 24h, 7d or 30d"}
	}
	return now.Add(-d), now, nil
}

func (s *Server) probeGet(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.probeStore()
	p, err := st.Get(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.probeError(w, err)
		return
	}
	from, to, err := probeRange(r)
	if err != nil {
		s.probeError(w, err)
		return
	}
	detail, err := st.Detail(r.Context(), p, from, to)
	if err != nil {
		s.internalError(w, err)
		return
	}
	m, err := st.Module(r.Context(), sess.TenantID, p.Module)
	var mod *probes.Module
	if err == nil {
		red := m.Redacted()
		mod = &red
	}
	writeJSON(w, http.StatusOK, map[string]any{"probe": p, "module": mod, "detail": detail})
}

func (s *Server) probeResults(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.probeStore()
	p, err := st.Get(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.probeError(w, err)
		return
	}
	from, to, err := probeRange(r)
	if err != nil {
		s.probeError(w, err)
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	out, err := st.Results(r.Context(), p, from, to, r.URL.Query().Get("failures") == "1", limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// --- modules

type moduleItem struct {
	probes.Module
	Probes int `json:"probes"` // how many probes use it
}

func (s *Server) probeModulesList(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.probeStore()
	mods, err := st.Modules(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	used, err := st.ModuleUsage(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := make([]moduleItem, 0, len(mods))
	for _, m := range mods {
		out = append(out, moduleItem{Module: m.Redacted(), Probes: used[m.Name]})
	}
	writeJSON(w, http.StatusOK, out)
}

func decodeModule(r *http.Request) (*probes.Module, error) {
	var m probes.Module
	if err := readJSON(r, &m); err != nil {
		return nil, probes.ValidationError{Msg: "invalid JSON body"}
	}
	m.Builtin = false
	return &m, nil
}

func (s *Server) probeModuleCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	m, err := decodeModule(r)
	if err == nil {
		m.ID = ""
		err = s.probeStore().CreateModule(r.Context(), sess.TenantID, m)
	}
	if err != nil {
		s.probeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, m.Redacted())
}

func (s *Server) probeModuleUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	m, err := decodeModule(r)
	if err == nil {
		m.ID = r.PathValue("id")
		err = s.probeStore().UpdateModule(r.Context(), sess.TenantID, m)
	}
	if err != nil {
		s.probeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m.Redacted())
}

func (s *Server) probeModuleDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	if err := s.probeStore().DeleteModule(r.Context(), sess.TenantID, r.PathValue("id")); err != nil {
		s.probeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- test and run now

// errNoProber means the prober is not deployed (PROBER_URL unset).
var errNoProber = errors.New("the prober is not running in this installation")

// runProbe asks the prober to check target with module once.
func (s *Server) runProbe(ctx context.Context, m probes.Module, target string, timeoutS int) (probes.Result, error) {
	var res probes.Result
	if s.cfg.ProberURL == "" {
		return res, errNoProber
	}
	body, _ := json.Marshal(map[string]any{"module": m, "target": target, "timeout_s": timeoutS})
	ctx, cancel := context.WithTimeout(ctx, time.Duration(timeoutS+5)*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.cfg.ProberURL+"/run", bytes.NewReader(body))
	if err != nil {
		return res, err
	}
	req.Header.Set("Content-Type", "application/json")
	if s.cfg.ProberToken != "" {
		req.Header.Set("X-Prober-Token", s.cfg.ProberToken)
	}
	// The API client's 10 s timeout is shorter than a probe's; the context
	// above bounds this call instead.
	resp, err := (&http.Client{Transport: s.client.Transport}).Do(req)
	if err != nil {
		return res, fmt.Errorf("prober: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return res, fmt.Errorf("prober answered %s", resp.Status)
	}
	return res, json.NewDecoder(resp.Body).Decode(&res)
}

// probeTest checks a target once without saving: a saved module by name or
// a module being edited (inline, validated like a saved one).
func (s *Server) probeTest(w http.ResponseWriter, r *http.Request, sess Session) {
	var body struct {
		Target   string         `json:"target"`
		Module   string         `json:"module"`
		Inline   *probes.Module `json:"module_config"`
		ModuleID string         `json:"module_id"` // the module being edited: its stored secrets fill the placeholders
		TimeoutS int            `json:"timeout_s"`
	}
	if err := readJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if !s.allow(r.Context(), "probe-test", sess.TenantID, 30, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "too many tests; wait a minute")
		return
	}
	st := s.probeStore()
	var m probes.Module
	if body.Inline != nil {
		m = *body.Inline
		if body.ModuleID != "" {
			prev, err := st.ModuleByID(r.Context(), sess.TenantID, body.ModuleID)
			if err != nil {
				s.probeError(w, err)
				return
			}
			// The stored secrets of a saved module go only where an admin says.
			if credentialsDenied(w, sess, prev) {
				return
			}
			m.KeepSecrets(prev)
		}
		name := m.Name
		if name == "" {
			m.Name = "unsaved"
		}
		if err := m.Validate(); err != nil {
			s.probeError(w, err)
			return
		}
		m.Name = name
	} else {
		var err error
		if m, err = st.Module(r.Context(), sess.TenantID, body.Module); err != nil {
			s.probeError(w, probes.ValidationError{Msg: fmt.Sprintf("module %q does not exist", body.Module)})
			return
		}
		if credentialsDenied(w, sess, m) {
			return
		}
	}
	target, err := probes.CheckTarget(m.Prober, body.Target)
	if err != nil {
		s.probeError(w, err)
		return
	}
	if body.TimeoutS < 1 || body.TimeoutS > 60 {
		body.TimeoutS = 10
	}
	res, err := s.runProbe(r.Context(), m, target, body.TimeoutS)
	if errors.Is(err, errNoProber) {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	if err != nil {
		s.log.Warn("probe test", "tenant", sess.TenantID, "err", err)
		writeError(w, http.StatusBadGateway, "the prober did not answer; try again")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"target": target, "result": res})
}

// probeRunNow checks a saved probe at once and stores the result.
func (s *Server) probeRunNow(w http.ResponseWriter, r *http.Request, sess Session) {
	if !s.allow(r.Context(), "probe-test", sess.TenantID, 30, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "too many runs; wait a minute")
		return
	}
	st := s.probeStore()
	p, err := st.Get(r.Context(), sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.probeError(w, err)
		return
	}
	m, err := st.Module(r.Context(), sess.TenantID, p.Module)
	if err != nil {
		s.probeError(w, probes.ValidationError{Msg: fmt.Sprintf("module %q does not exist", p.Module)})
		return
	}
	res, err := s.runProbe(r.Context(), m, p.Target, p.TimeoutS)
	if errors.Is(err, errNoProber) {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	if err != nil {
		s.log.Warn("probe run", "tenant", sess.TenantID, "err", err)
		writeError(w, http.StatusBadGateway, "the prober did not answer; try again")
		return
	}
	if err := st.Save(r.Context(), sess.TenantID, p.ID, res); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
