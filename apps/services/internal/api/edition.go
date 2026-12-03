package api

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// The edition of the API (docs/editions.md). Community, the zero value, is
// one organization on fixed stores, made by the first run, with no public
// sign-up (only invitations). The managed service (cloud) adds public
// sign-up (Config.PublicSignup) and everything else through its extension
// points; the edition itself is only reported to the portal.

// publicSignup reports whether anyone may sign up (Config.PublicSignup:
// the managed service); otherwise the installation has one organization,
// made by the first run, and people join by invitation.
func (s *Server) publicSignup() bool { return s.cfg.PublicSignup }

// initEdition fills in the extension points the caller left nil. The
// commercial ones (Limits, Catalog, Accounts) default to the community's in
// both editions: the cloud's binaries (another edition) pass their own, and
// pkg/bootstrap refuses to start the cloud edition without them.
func (s *Server) initEdition() {
	s.cfg.Edition = s.cfg.Edition.Normalize()
	if s.cfg.Limits == nil {
		s.cfg.Limits = edition.NoLimits{Guards: edition.DefaultGuards()}
	}
	if s.cfg.Provisioner == nil {
		// Stores made outside the platform, ready once they answer (the
		// community's fixed stores come as edition.FixedStores).
		s.cfg.Provisioner = tenantStacks{s}
	}
	if s.cfg.Catalog == nil {
		s.cfg.Catalog = edition.NoCatalog{}
	}
	if s.cfg.Accounts == nil {
		s.cfg.Accounts = edition.NoAccounts{}
	}
	if s.store != nil && (s.store.Limits == nil || s.store.Catalog == nil || s.store.Lifecycle == nil) {
		// A copy: the caller's store (shared by tests) keeps its own.
		st := *s.store
		if st.Limits == nil {
			st.Limits = s.cfg.Limits
		}
		if st.Catalog == nil {
			st.Catalog = s.cfg.Catalog
		}
		if st.Lifecycle == nil {
			st.Lifecycle = s.cfg.Accounts
		}
		s.store = &st
	}
}

// tenantStacks is the Provisioner of stores per tenant made outside the
// platform (the cloud's tenant-sync writes them to GitOps): nothing to
// create here, and a stack is ready once every component answers.
type tenantStacks struct{ s *Server }

func (tenantStacks) Provision(context.Context, string, edition.Size) error { return nil }
func (tenantStacks) Resize(context.Context, string, edition.Size) error    { return nil }
func (tenantStacks) Remove(context.Context, string) error                  { return nil }

func (p tenantStacks) Ready(ctx context.Context, org string) (edition.Readiness, error) {
	down, err := p.s.stackDown(ctx, org)
	if err != nil {
		return edition.Readiness{}, err
	}
	return edition.Readiness{Ready: len(down) == 0, Down: down}, nil
}

// stackDown lists the components of a tenant's stack that do not answer.
func (s *Server) stackDown(ctx context.Context, org string) ([]string, error) {
	t, err := s.store.Tenant(ctx, org)
	if err != nil {
		return nil, err
	}
	down := []string{}
	for _, h := range s.probe(ctx, org, t.EventsEnabled) {
		if h.Status == "down" {
			down = append(down, h.Component)
		}
	}
	return down, nil
}

// quota is what the tenant may use, from the edition's Limits. On error it
// answers the community default (no commercial limit): a failed lookup must
// not lock an organization out of its own data.
func (s *Server) quota(ctx context.Context, t store.Tenant) edition.Quota {
	q, err := edition.QuotaOf(ctx, s.cfg.Limits, t.Account())
	if err != nil {
		s.log.Warn("limits", "tenant", t.ID, "err", err)
		q, _ = edition.NoLimits{Guards: edition.DefaultGuards()}.Quota(ctx, t.Account())
	}
	return q
}

// limitsView is the quota as the portal reads it (/api/me "limits"). Zero
// means no limit.
func limitsView(q edition.Quota) map[string]any {
	ret := map[string]int{}
	for sig, d := range q.RetentionDays {
		ret[string(sig)] = d
	}
	return map[string]any{
		"commercial":       q.Commercial,
		"max_members":      q.Members,
		"max_environments": q.Environments,
		"max_alert_rules":  q.AlertRules,
		"retention_days":   ret,
		"hourly_series":    q.HourlySeries,
		"rum":              map[string]any{"replay": q.RUM.Replay, "max_session_bytes": q.RUM.MaxSessionBytes, "max_session_hours": q.RUM.MaxSessionHours},
		"data_export":      q.DataExport,
	}
}

// usageLimits are what the Usage numbers are compared with, from the
// edition's Limits (each signal's share of a pool, daily ceilings,
// retention); in the community edition only the retention of the fixed
// stores (no pool share or ceiling to show).
func (s *Server) usageLimits(ctx context.Context, t store.Tenant) usageLimits {
	q := s.quota(ctx, t)
	u := usageLimits{Plan: q.Plan, Signals: map[signals.Signal]signalLimit{}, HourlySeries: q.HourlySeries,
		MetricPointsPerMinute: q.MetricPointsPerMinute, PoolBytes: q.Pool.Bytes, MaxRetentionDays: q.Pool.MaxRetentionDays,
		Pool: q.Pool.Signals, Compression: q.Pool.Compression}
	// Without a pool, the same pool signals and ratio, so the Usage payload
	// keeps one shape in both editions (shares stay zero).
	if u.MaxRetentionDays == 0 {
		u.MaxRetentionDays = 30
	}
	if len(u.Pool) == 0 {
		u.Pool = []signals.Signal{signals.Logs, signals.Traces, signals.Events}
	}
	if u.Compression == 0 {
		u.Compression = defaultCompression
	}
	for _, sig := range signals.All {
		u.Signals[sig] = signalLimit{StorageBytes: q.Storage(sig), DailyBytes: q.DailyBytes[sig], RetentionDays: q.Retention(sig)}
	}
	return u
}

// setupRoutes: what the portal needs before anyone signs in (the edition,
// whether anyone may sign up, whether the first run is pending) and, without
// public sign-up, the first run itself.
func (s *Server) setupRoutes(rt routes) {
	rt.public("GET /api/setup", s.setupStatus)
	if !s.publicSignup() {
		rt.public("POST /api/setup", s.setupCreate)
		// The portal's startup screen while the stack starts.
		rt.public("GET /api/boot", s.boot)
	}
}

func (s *Server) setupStatus(w http.ResponseWriter, r *http.Request) {
	out := map[string]any{"edition": s.cfg.Edition.String(), "signup": s.publicSignup(), "required": false}
	if !s.publicSignup() && s.store != nil {
		done, err := s.store.Organized(r.Context())
		if err != nil {
			s.internalError(w, err)
			return
		}
		out["required"] = !done
	}
	writeJSON(w, http.StatusOK, out)
}

type setupReq struct {
	Organization string `json:"organization"`
	Email        string `json:"email"`
	Username     string `json:"username"`
	Password     string `json:"password"`
}

// setupCreate is the community first run: the organization and its first
// admin, once. Afterwards it answers 409 and people join by invitation.
func (s *Server) setupCreate(w http.ResponseWriter, r *http.Request) {
	var req setupReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !s.allow(r.Context(), "setup-ip", s.clientIP(r), 30, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again later")
		return
	}
	u, t, key, err := s.createOrganization(r.Context(), req)
	var bad badSetup
	switch {
	case errors.As(err, &bad):
		writeError(w, http.StatusBadRequest, bad.Error())
		return
	case errors.Is(err, store.ErrAlreadySetUp):
		writeError(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, store.ErrDuplicate):
		writeError(w, http.StatusConflict, err.Error())
		return
	case err != nil:
		s.internalError(w, err)
		return
	}
	if err := s.newSession(r.Context(), w, u, t.ID); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"tenant": t.ID, "token": key})
}

type badSetup struct{ msg string }

func (b badSetup) Error() string { return b.msg }

// createOrganization validates and runs the first run (portal or headless).
func (s *Server) createOrganization(ctx context.Context, req setupReq) (store.User, store.Tenant, string, error) {
	req.Email = strings.TrimSpace(req.Email)
	req.Username = strings.TrimSpace(req.Username)
	req.Organization = strings.TrimSpace(req.Organization)
	if addr, err := mail.ParseAddress(req.Email); err != nil || addr.Address != req.Email {
		return store.User{}, store.Tenant{}, "", badSetup{"invalid email"}
	}
	if !store.ValidUsername(req.Username) {
		return store.User{}, store.Tenant{}, "", badSetup{"username must be 3-32 chars: letters, digits, _ . -"}
	}
	if store.ReservedUsername(req.Username) {
		return store.User{}, store.Tenant{}, "", badSetup{"this username is reserved (admin, root, grafana and a few others have a meaning in the platform or Grafana): choose another, like your own name"}
	}
	if req.Organization == "" {
		req.Organization = req.Username
	}
	if !validOrgName(req.Organization) {
		return store.User{}, store.Tenant{}, "", badSetup{"organization name must have 2 to 80 characters"}
	}
	hash, err := password.Hash(req.Password)
	if err != nil {
		return store.User{}, store.Tenant{}, "", badSetup{err.Error()}
	}
	return s.openOrganization(ctx, req, hash, false)
}

// openOrganization stores the first run and opens the organization on the
// fixed stores.
func (s *Server) openOrganization(ctx context.Context, req setupReq, hash string, mustChange bool) (store.User, store.Tenant, string, error) {
	u, t, key, err := s.store.SetupOrganization(ctx, req.Email, req.Username, hash, req.Organization, mustChange)
	if err != nil {
		return u, t, "", err
	}
	if err := s.cfg.Provisioner.Provision(ctx, t.ID, edition.Size{Events: t.EventsEnabled}); err != nil {
		s.log.Warn("provision", "tenant", t.ID, "err", err)
	}
	// The fixed stores are already there: open ingestion right away.
	if err := s.state.SetTenant(ctx, t.ID, t.Status, t.PlanID); err != nil {
		s.log.Warn("redis set tenant", "err", err) // Reconcile fixes it later
	}
	_ = s.state.SetEvents(ctx, t.ID, true)
	toks, _ := s.store.Tokens(ctx, t.ID)
	for _, tk := range toks {
		_ = s.state.PutToken(ctx, tk.Hash, t.ID, tk.Environment)
	}
	s.log.Info("organization created", "tenant", t.ID, "admin", u.Username)
	return u, t, key, nil
}

// SetupAdmin is the headless first run (ADMIN_EMAIL, ADMIN_USERNAME,
// ADMIN_PASSWORD): it creates the organization and admin when none exists
// and does nothing otherwise. Installations without public sign-up only.
func (s *Server) SetupAdmin(ctx context.Context, org, email, username, pw string) (bool, error) {
	if s.publicSignup() {
		return false, errors.New("ADMIN_EMAIL is a community edition setting: with public sign-up organizations are made by sign-up")
	}
	_, _, _, err := s.createOrganization(ctx, setupReq{Organization: org, Email: email, Username: username, Password: pw})
	if errors.Is(err, store.ErrAlreadySetUp) {
		return false, nil
	}
	return err == nil, err
}

// Default admin of a community first run, like Grafana's: user admin,
// password admin, which must be changed at the first sign-in (the API
// refuses everything else until then, requireSession).
const (
	DefaultAdminUsername = "admin"
	DefaultAdminPassword = "admin"
	defaultAdminEmail    = "admin@localhost"
	defaultOrganization  = "nochaos"
)

// SetupDefaultAdmin creates the organization with the default admin when
// none exists and does nothing otherwise. Installations without public
// sign-up only; ADMIN_EMAIL (SetupAdmin) takes its place when set.
func (s *Server) SetupDefaultAdmin(ctx context.Context) (bool, error) {
	if s.publicSignup() {
		return false, nil
	}
	if done, err := s.store.Organized(ctx); err != nil || done {
		return false, err
	}
	hash, err := password.HashDefault(DefaultAdminPassword)
	if err != nil {
		return false, err
	}
	// The username is reserved for anyone else (store.ReservedUsername).
	// Grafana has no account named admin (its seed and every stack set
	// GF_SECURITY_DISABLE_INITIAL_ADMIN_CREATION), so the auth proxy maps
	// this user to a plain Grafana user like any other.
	_, _, _, err = s.openOrganization(ctx, setupReq{Organization: defaultOrganization, Email: defaultAdminEmail, Username: DefaultAdminUsername}, hash, true)
	if errors.Is(err, store.ErrAlreadySetUp) {
		return false, nil
	}
	return err == nil, err
}

// signupClosed answers sign-up attempts in the community edition: people
// join an installation by invitation from its admin.
func (s *Server) signupClosed(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusForbidden, "sign-up is closed on this installation: ask an admin for an invitation")
}
