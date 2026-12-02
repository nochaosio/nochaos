package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Extensions (pkg/extension): routes and jobs added by code outside this
// module, such as another edition's routes. They are registered once,
// collected here, then mounted by Handler and started by RunBackground.

type extRoute struct {
	pattern string
	h       http.HandlerFunc
	// authed routes: the minimum role and the handler behind requireSession.
	role   string
	authed extension.AuthenticatedHandler
}

// extHost is the server as an extension sees it.
type extHost struct{ s *Server }

func (h extHost) DB() *pgxpool.Pool {
	if h.s.store == nil {
		return nil
	}
	return h.s.store.DB
}
func (h extHost) Logger() *slog.Logger                           { return h.s.log }
func (h extHost) PublicURL() string                              { return h.s.cfg.PublicURL }
func (h extHost) SendMail(to, subject, body string)              { h.s.sendMail(to, subject, body) }
func (h extHost) ClientIP(r *http.Request) string                { return h.s.clientIP(r) }
func (h extHost) Inc(metric string, labels ...string)            { h.s.m.Inc(metric, labels...) }
func (h extHost) InternalError(w http.ResponseWriter, err error) { h.s.internalError(w, err) }
func (h extHost) Redis() *redis.Client                           { return h.s.rdb }
func (h extHost) SetTenantState(ctx context.Context, tenant, status, plan string) error {
	h.s.tenantStatus.Delete(tenant)
	return h.s.state.SetTenant(ctx, tenant, status, plan)
}
func (h extHost) StartSession(ctx context.Context, w http.ResponseWriter, userID, tenant string) error {
	u, err := h.s.store.UserByID(ctx, userID)
	if err != nil {
		return err
	}
	return h.s.newSession(ctx, w, u, tenant)
}
func (h extHost) EndSessions(ctx context.Context, userID string) { h.s.endSessions(ctx, userID) }
func (h extHost) Audit(r *http.Request, s extension.Session, action string, t extension.AuditTarget, details map[string]any) {
	h.s.audit(r, platformSession(s), action, auditTarget{Type: t.Type, ID: t.ID, Label: t.Label}, details)
}

// extSession is a checked platform session as an extension sees it.
func extSession(s Session) extension.Session {
	return extension.Session{UserID: s.UserID, TenantID: s.TenantID, Username: s.Username, Role: s.Role, ReadOnly: s.ReadOnly, MFA: s.MFA}
}

// platformSession is the reverse, for the audit log.
func platformSession(s extension.Session) Session {
	return Session{UserID: s.UserID, TenantID: s.TenantID, Username: s.Username, Role: s.Role, ReadOnly: s.ReadOnly, MFA: s.MFA}
}

func (h extHost) Allow(ctx context.Context, name, subject string, limit int, window time.Duration) bool {
	return h.s.allow(ctx, name, subject, limit, window)
}

func (h extHost) StoredPerDay(ctx context.Context, tenant string) (map[signals.Signal]float64, error) {
	t, err := h.s.store.Tenant(ctx, tenant)
	if err != nil {
		return nil, err
	}
	st, _ := h.s.rdb.HGetAll(ctx, keys.Storage(tenant)).Result()
	rates, err := h.s.storedRates(ctx, t, h.s.usageLimits(ctx, t), st)
	if err != nil {
		return nil, err
	}
	return rates.stored, nil
}

func (h extHost) CheckPassword(ctx context.Context, userID, pw string) (bool, error) {
	u, err := h.s.store.UserByID(ctx, userID)
	if err != nil {
		return false, err
	}
	ok, err := password.Verify(pw, u.PasswordHash)
	if err != nil {
		return false, nil // not a usable hash (a user an edition created without a password)
	}
	return ok, nil
}

func (h extHost) PurgeTenantData(ctx context.Context, tenant string) error {
	if !ids.ValidTenantID(tenant) {
		return errors.New("invalid tenant id")
	}
	if h.s.objects == nil {
		return extension.ErrPurgeIncomplete // no proof of object cleanup
	}
	if _, err := h.s.objects.DeletePrefix(ctx, objstore.TenantPrefix(tenant)); err != nil {
		return err
	}
	if err := h.s.store.PurgeTenantData(ctx, tenant); err != nil {
		return err
	}
	return h.s.rdb.Del(ctx, keys.TenantPrivacy(tenant), keys.Live(tenant), keys.Storage(tenant), keys.Insights(tenant), keys.RUMSessionStorage(tenant)).Err()
}

func (h extHost) IngestURL() string { return h.s.cfg.IngestURL }

func (h extHost) Session(r *http.Request) (extension.Session, bool) {
	sess, ok := h.s.session(r)
	return extSession(sess), ok
}

func (h extHost) Components(ctx context.Context, tenant string) []extension.ComponentHealth {
	out := []extension.ComponentHealth{}
	for _, c := range h.s.probe(ctx, tenant, true) {
		out = append(out, extension.ComponentHealth{Component: c.Component, Status: c.Status, LatencyMS: c.LatencyMS, Detail: c.Detail})
	}
	return out
}

func (h extHost) SetTenantDeadline(ctx context.Context, tenant string, at time.Time) error {
	return h.s.rdb.Set(ctx, keys.TenantDeadline(tenant), at.UnixMilli(), 0).Err()
}

func (h extHost) PutIngestKey(ctx context.Context, tenant, env, plain string) error {
	hash, err := h.s.store.PutIngestKey(ctx, tenant, env, plain)
	if err != nil {
		return err
	}
	return h.s.state.PutToken(ctx, hash, tenant, env)
}

func (h extHost) ApplyConfig(ctx context.Context, tenant, format, document string) error {
	t, err := h.s.store.Tenant(ctx, tenant)
	if err != nil {
		return err
	}
	sess := Session{UserID: t.UserID, TenantID: tenant, Role: store.RoleOwner}
	e := h.s.newConfigEnv(ctx, sess)
	res, errs, err := e.plan(configRequest{Format: format, Document: document})
	if err != nil {
		return err
	}
	if len(errs) > 0 {
		return errs[0]
	}
	event := audit.Event{TenantID: tenant, ActorKind: audit.KindSystem, Action: "config.apply", TargetType: "config",
		Details: map[string]any{"create": res.Summary["create"], "update": res.Summary["update"], "unchanged": res.Summary["unchanged"]}}
	ce, err := e.apply(res, false, event)
	if err != nil {
		return err
	}
	if ce != nil {
		return *ce
	}
	return nil
}

func (h extHost) EnsurePrivacyPolicy(ctx context.Context, tenant string, raw json.RawMessage) error {
	if _, found, err := h.s.loadPolicy(ctx, tenant); err != nil || found {
		return err
	}
	var p privacy.Policy
	if err := json.Unmarshal(raw, &p); err != nil {
		return err
	}
	if err := p.Validate(); err != nil {
		return err
	}
	p.Salt = randomHex(32)
	stored, _ := json.Marshal(p)
	if _, err := h.s.store.DB.Exec(ctx, `INSERT INTO privacy_policies (tenant_id, policy) VALUES ($1,$2) ON CONFLICT DO NOTHING`, tenant, stored); err != nil {
		return err
	}
	return h.s.mirrorPolicy(ctx, tenant, p)
}

func (h extHost) PingHeartbeats(ctx context.Context, tenant string, slugs []string) error {
	_, err := h.s.store.DB.Exec(ctx, `UPDATE heartbeats SET last_ping_at=now() WHERE tenant_id=$1 AND slug = ANY($2)`, tenant, slugs)
	return err
}

// extRegistrar records what one extension declares.
type extRegistrar struct {
	s    *Server
	name string
}

func (r extRegistrar) Public(pattern string, h http.HandlerFunc) {
	r.s.extRoutes = append(r.s.extRoutes, extRoute{pattern: pattern, h: h})
}

func (r extRegistrar) Authenticated(pattern, role string, h extension.AuthenticatedHandler) {
	switch role {
	case extension.RoleViewer, extension.RoleMember, extension.RoleAdmin, extension.RoleOwner:
	default:
		panic("extension " + r.name + ": unknown role " + role + " for " + pattern)
	}
	r.s.extRoutes = append(r.s.extRoutes, extRoute{pattern: pattern, role: role, authed: h})
	if r.s.extRoles == nil {
		r.s.extRoles = http.NewServeMux()
	}
	// The pattern, matched like the route itself, names its role.
	r.s.extRoles.Handle(pattern, roleHandler(role))
}

// roleHandler carries a route's role in the extRoles mux; it never serves.
type roleHandler string

func (roleHandler) ServeHTTP(http.ResponseWriter, *http.Request) {}

// extRole is the role an extension declared for the route r matches.
func (s *Server) extRole(r *http.Request) (string, bool) {
	if s.extRoles == nil {
		return "", false
	}
	h, pattern := s.extRoles.Handler(r)
	role, ok := h.(roleHandler)
	return string(role), ok && pattern != ""
}

func (r extRegistrar) Me(f extension.MeFields) { r.s.extMe = append(r.s.extMe, f) }

func (r extRegistrar) Usage(f extension.UsageFields) { r.s.extUsage = append(r.s.extUsage, f) }

// usageFields collects what the extensions add to the pool of /api/usage.
func (s *Server) usageFields(ctx context.Context, tenant string) (map[string]any, error) {
	s.registerExtensions()
	var out map[string]any
	for _, f := range s.extUsage {
		fields, err := f(ctx, tenant)
		if err != nil {
			return nil, err
		}
		for k, v := range fields {
			if out == nil {
				out = map[string]any{}
			}
			out[k] = v
		}
	}
	return out, nil
}

func (r extRegistrar) Verified(f func(ctx context.Context, tenant string)) {
	r.s.extVerified = append(r.s.extVerified, f)
}

// meFields merges what the extensions add to /api/me into out.
func (s *Server) meFields(ctx context.Context, sess Session, out map[string]any) error {
	s.registerExtensions()
	for _, f := range s.extMe {
		fields, err := f(ctx, extSession(sess))
		if err != nil {
			return err
		}
		for k, v := range fields {
			out[k] = mergeMe(out[k], k, v)
		}
	}
	return nil
}

// mergeMe is the value of key k after an extension's v: the fields of
// "tenant" add to the platform's account object, every other key replaces.
func mergeMe(old any, k string, v any) any {
	add, ok := v.(map[string]any)
	if k != "tenant" || !ok || old == nil {
		return v
	}
	merged := map[string]any{}
	if b, err := json.Marshal(old); err == nil {
		_ = json.Unmarshal(b, &merged)
	}
	for kk, vv := range add {
		merged[kk] = vv
	}
	return merged
}

// verified runs the extensions' Verified hooks for a started account.
func (s *Server) verified(ctx context.Context, tenant string) {
	s.registerExtensions()
	for _, f := range s.extVerified {
		f(ctx, tenant)
	}
}

func (r extRegistrar) Activated(f func(ctx context.Context, tenant string)) {
	r.s.extActivated = append(r.s.extActivated, f)
}

func (r extRegistrar) SessionCheck(f extension.SessionCheck) {
	r.s.extChecks = append(r.s.extChecks, f)
}

// activated runs the extensions' Activated hooks.
func (s *Server) activated(ctx context.Context, tenant string) {
	s.registerExtensions()
	for _, f := range s.extActivated {
		f(ctx, tenant)
	}
}

// sessionChecks runs the extensions' SessionCheck hooks; it answers false
// (and the refusal) when one refuses.
func (s *Server) sessionChecks(w http.ResponseWriter, r *http.Request, sess Session) bool {
	s.registerExtensions()
	for _, f := range s.extChecks {
		if code, msg := f(r, extSession(sess)); code != 0 {
			writeError(w, code, msg)
			return false
		}
	}
	return true
}

func (r extRegistrar) Job(j extension.Job) {
	r.s.extJobs = append(r.s.extJobs, job{name: r.name + "-" + j.Name, every: j.Every, timeout: j.Timeout, exclusive: j.Exclusive, run: j.Run})
}

// registerExtensions calls Register on every extension, once per server.
func (s *Server) registerExtensions() {
	s.extOnce.Do(func() {
		for _, e := range s.cfg.Extensions {
			e.Register(extHost{s}, extRegistrar{s: s, name: e.Name()})
		}
	})
}

// mountExtensions serves the routes of the extensions.
func (s *Server) mountExtensions(rt routes) {
	s.registerExtensions()
	for _, r := range s.extRoutes {
		if r.authed != nil {
			h := r.authed
			rt.authed(r.pattern, func(w http.ResponseWriter, req *http.Request, sess Session) { h(w, req, extSession(sess)) })
			continue
		}
		rt.public(r.pattern, r.h)
	}
}

// runExtensionJobs starts the jobs of the extensions.
func (s *Server) runExtensionJobs(ctx context.Context) {
	s.registerExtensions()
	for _, j := range s.extJobs {
		s.start(ctx, j)
	}
}
