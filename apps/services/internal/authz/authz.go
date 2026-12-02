// Package authz implements Envoy's HTTP ext_authz
// (docs/architecture.md#authentication-and-tenant-injection, docs/decisions.md
// D5).
//
// For each ingestion request Envoy calls <prefix><original path> with the
// Authorization header. The response is:
//
//	200 + x-tenant-id   allowed (Envoy copies x-tenant-id to the upstream)
//	401                 missing, invalid or revoked token
//	403                 tenant provisioning, suspended or deleted, account
//	                    deadline passed; unknown path. Refused here, before
//	                    the gateways write to Kafka, so a client of an
//	                    inactive account never gets a 200 for dropped data
//	                    (tenant-router still drops late messages as a safety net)
//	429                 an ingestion limit reached for the signal, rate limited, or
//	                    too many missing or unknown tokens from the client address
//	503                 Redis unreachable for longer than StaleFor
package authz

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

const (
	HeaderTenant = "x-tenant-id"
	// HeaderEnv carries the environment the key is scoped to. The gateway
	// stamps it as deployment.environment.name, overriding the SDK value.
	HeaderEnv = "x-oop-env"
)

type Config struct {
	// Limits answers what an organization may use: the request rate and
	// whether ingestion is admitted against volume allowances. Nil: the
	// community default (no commercial limit, default guards).
	Limits edition.Limits
	// CheckPayload holds every OTLP and events body to the ingestion limits
	// (limits.go) even when no admission meters it. The bootstrap turns it
	// on; with admission the bodies are checked anyway.
	CheckPayload bool
	// Admission meters ingestion against volume allowances (an edition's).
	// Nil: none (the community edition).
	Admission edition.Admission
	// Class is the edition's account class (signals.AccountClass); the
	// zero value: none.
	Class signals.AccountClass
	// ClassAdmission admits the accounts of Class. Nil: they cannot ingest.
	ClassAdmission edition.ClassAdmission
	// Messages replaces the text of refusals by reason (the reasons the
	// edition's Admission and ClassAdmission answer, or its own wording).
	Messages   map[string]string
	PathPrefix string        // prefix Envoy adds before the original path
	FreshFor   time.Duration // local cache TTL (5 s)
	StaleFor   time.Duration // how long to serve from cache while Redis is down (60 s)
	MaxEntries int           // cache bound: random tokens must not grow memory (100k)
	Replicas   int           // replicas assumed until the live peer count is known (RunPeers)
	// BadKeysPerMinute is how many requests with a missing or unknown token
	// one client address may send per minute before getting 429 (0: no
	// limit). Requests with a valid key are not counted.
	BadKeysPerMinute int
	// XFFHops is the X-Forwarded-For entry, from the right, that holds the
	// client address (CLIENT_IP_XFF_HOPS, as for the API; default 1: Envoy).
	XFFHops int
}

type Server struct {
	cfg   Config
	rdb   *redis.Client
	m     *metrics.Registry
	mx    authzMetrics
	now   func() time.Time
	vals  *ttlcache.Cache[string] // Redis key -> value ("" = missing)
	lim   *limiter
	bad   *badKeys
	adm   edition.Admission
	peers atomic.Int64 // live authz replicas, from RunPeers; 0 = unknown
	// meter bounds the bodies decoded at once: each 4 MiB request expands
	// several times when decompressed and unmarshalled, and unbounded
	// concurrency would OOM-kill authz under load.
	meter chan struct{}
}

// authzMetrics are the label-free series of the decision path, bound once.
type authzMetrics struct {
	decisionDuration *metrics.Histogram
	redisErrors      *metrics.Counter
	cacheSkipped     *metrics.Counter
	cacheResets      *metrics.Counter
}

func newAuthzMetrics(m *metrics.Registry) authzMetrics {
	return authzMetrics{
		decisionDuration: m.Histogram("oop_authz_decision_duration_seconds"),
		redisErrors:      m.Counter("oop_authz_redis_errors_total"),
		cacheSkipped:     m.Counter("oop_authz_cache_skipped_total"),
		cacheResets:      m.Counter("oop_authz_cache_resets_total"),
	}
}

// MeterConcurrency is how many request bodies one replica decodes at once.
const MeterConcurrency = 16

func New(cfg Config, rdb *redis.Client, m *metrics.Registry) *Server {
	if cfg.FreshFor == 0 {
		cfg.FreshFor = 5 * time.Second
	}
	if cfg.StaleFor == 0 {
		cfg.StaleFor = 60 * time.Second
	}
	if cfg.Replicas < 1 {
		cfg.Replicas = 1
	}
	if cfg.MaxEntries <= 0 {
		cfg.MaxEntries = 100_000
	}
	s := &Server{meter: make(chan struct{}, MeterConcurrency), cfg: cfg, rdb: rdb, m: m, mx: newAuthzMetrics(m), now: time.Now, lim: newLimiter(), bad: newBadKeys(cfg.BadKeysPerMinute, 0)}
	// Entries older than StaleFor are useless even as a fallback and leave
	// first. A full cache stops taking misses (a flood of random tokens
	// costs Redis lookups, never unbounded memory); a real value evicts
	// the oldest entry.
	s.vals = ttlcache.New(ttlcache.Options[string]{
		TTL: cfg.FreshFor, Stale: cfg.StaleFor, MaxEntries: cfg.MaxEntries,
		Now:     func() time.Time { return s.now() },
		Load:    s.load,
		Admit:   func(v string) bool { return v != "" },
		OnSkip:  func() { s.mx.cacheSkipped.Inc() },
		OnEvict: func() { s.mx.cacheResets.Inc() },
	})
	s.adm = cfg.Admission
	return s
}

// RunAdmission runs the admission's background work until ctx is done.
func (s *Server) RunAdmission(ctx context.Context) {
	if s.adm != nil {
		s.adm.Run(ctx)
	}
}

// CloseAdmission hands back what the admission holds (graceful shutdown).
func (s *Server) CloseAdmission(ctx context.Context) {
	if s.adm != nil {
		s.adm.Close(ctx)
	}
}

// Watch listens for revocations and tenant changes and invalidates the cache
// immediately. Blocks until ctx is done; go-redis reconnects on its own.
func (s *Server) Watch(ctx context.Context) {
	sub := s.rdb.Subscribe(ctx, keys.ChanTokenRevoked, keys.ChanTenantChanged)
	defer sub.Close()
	ch := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-ch:
			if !ok {
				return
			}
			switch msg.Channel {
			case keys.ChanTokenRevoked:
				s.vals.Delete(keys.Token(msg.Payload))
				s.vals.Delete(keys.Token(msg.Payload) + envSuffix)
			case keys.ChanTenantChanged:
				s.vals.Delete(keys.TenantStatus(msg.Payload))
				s.vals.Delete(keys.TenantPlan(msg.Payload))
				s.vals.Delete(keys.TenantEvents(msg.Payload))
				s.vals.Delete(keys.TenantDeadline(msg.Payload))
				for _, sig := range signals.All {
					s.vals.Delete(keys.Quota(msg.Payload, string(sig)))
				}
				if s.adm != nil {
					s.adm.Forget(msg.Payload)
				}
			}
			s.m.Inc("oop_authz_invalidations_total", "channel", msg.Channel)
		}
	}
}

var errUnavailable = errors.New("redis unavailable and cache expired")

// envSuffix caches a token's env field under its own key.
const envSuffix = "#env"

var tokenPrefix = keys.Token("")

// get reads a Redis key through the local cache: fresh for FreshFor, and
// served up to StaleFor old while Redis fails. A missing key is "".
func (s *Server) get(ctx context.Context, key string) (string, error) {
	v, err := s.vals.Get(ctx, key)
	if err != nil {
		return "", errUnavailable
	}
	return v, nil
}

// load reads key from Redis: "<token key>#env" is the env field of the
// token hash, a token key its tenant field, anything else a string.
func (s *Server) load(ctx context.Context, key string) (string, error) {
	var v string
	var err error
	if tok, ok := strings.CutSuffix(key, envSuffix); ok {
		v, err = s.rdb.HGet(ctx, tok, "env").Result()
	} else if strings.HasPrefix(key, tokenPrefix) {
		v, err = s.rdb.HGet(ctx, key, "tenant").Result()
	} else {
		v, err = s.rdb.Get(ctx, key).Result()
	}
	if errors.Is(err, redis.Nil) {
		return "", nil
	}
	if err != nil {
		s.mx.redisErrors.Inc()
		return "", err
	}
	return v, nil
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	code, tenant, env, signal, reason := s.decide(r)
	s.mx.decisionDuration.Observe(time.Since(start).Seconds())
	s.m.Inc("oop_authz_decisions_total", "code", metrics.Code(code), "signal", string(signal), "reason", reason)
	if code == http.StatusOK {
		w.Header().Set(HeaderTenant, tenant)
		w.Header().Set(HeaderEnv, env)
		w.WriteHeader(http.StatusOK)
		return
	}
	if code == http.StatusTooManyRequests {
		w.Header().Set("Retry-After", "300")
		if reason == "rate_limit" || reason == "bad_keys" {
			w.Header().Set("Retry-After", "1")
		}
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(code)
	_, _ = w.Write([]byte(s.message(code, reason, signal) + "\n"))
}

// message is the text of a refusal: the edition's own (Config.Messages)
// first, for the reasons its extension points produce or words it prefers.
func (s *Server) message(code int, reason string, signal signals.Signal) string {
	if m, ok := s.cfg.Messages[reason]; ok {
		return m
	}
	return message(code, reason, signal)
}

func message(code int, reason string, signal signals.Signal) string {
	switch reason {
	case "no_token":
		return "missing or malformed ingestion token: use Authorization: Bearer oop_..."
	case "unknown_token":
		return "invalid or revoked ingestion token"
	case "unknown_path":
		return "unknown ingestion path"
	case "rate_limit":
		return "ingestion rate limit exceeded"
	case "bad_keys":
		return "too many requests with a missing or invalid ingestion token from this address: retry later"
	case "unavailable":
		return "authentication temporarily unavailable"
	case "status_pending":
		return "account state is loading, retry shortly"
	case "email_unverified":
		return "confirm the account email: ingestion opens once the account is ready"
	case "deadline_passed":
		return "this account's deadline passed: the key no longer ingests"
	case "status_suspended":
		return "account is suspended: data sent now is refused, not stored, until the account is reactivated"
	case "status_deleted":
		return "account was deleted: this key no longer ingests data"
	case "status_provisioning":
		return "account is still being provisioned: ingestion opens once its stores are ready"
	case "events_disabled":
		return "events are not enabled for this account: enable them in the portal (Events page)"
	}
	if rule, ok := strings.CutPrefix(reason, "limit_"); ok {
		return "payload exceeds the ingestion limits (" + rule + "): at most " +
			fmt.Sprintf("%d levels of nested values, %d attributes per item, keys of %d bytes, values of %d KiB, log bodies of %d KiB, %d events and %d links per span, %d fields per business event",
				maxValueDepth, maxAttributes, maxKeyBytes, maxValueBytes>>10, maxBodyBytes>>10, maxSpanEvents, maxSpanLinks, maxEventFields)
	}
	if strings.HasPrefix(reason, "status_") {
		return "account is not active (" + strings.TrimPrefix(reason, "status_") + ")"
	}
	if code == http.StatusTooManyRequests {
		return "ingestion limit reached for " + string(signal) + " (" + reason + ")"
	}
	return http.StatusText(code)
}

// decide runs the ingestion checks in order; the first that refuses answers.
// Every helper returns code 0 to let the request go on.
func (s *Server) decide(r *http.Request) (code int, tenant, env string, signal signals.Signal, reason string) {
	signal, ok := signals.FromPath(s.ingestPath(r))
	if !ok {
		return http.StatusForbidden, "", "", "", "unknown_path"
	}
	tenant, env, code, reason = s.identify(r)
	if code != 0 {
		return code, tenant, env, signal, reason
	}
	ctx := r.Context()
	if code, reason = s.checkAccount(ctx, tenant, signal); code != 0 {
		return code, tenant, env, signal, reason
	}
	q := s.quota(ctx, tenant)
	if code, reason = s.checkRate(tenant, q); code != 0 {
		return code, tenant, env, signal, reason
	}
	inClass := s.cfg.Class.Has(tenant)
	if inClass {
		if code, reason = s.checkClass(r, tenant, signal); code != 0 {
			return code, tenant, env, signal, reason
		}
	}
	if !inClass && signal != signals.Sessions {
		switch {
		case s.adm != nil && q.Admission:
			code, reason = s.checkAdmission(r, tenant, signal)
		case s.cfg.CheckPayload:
			code, reason = s.checkPayload(r, signal)
		}
		if code != 0 {
			return code, tenant, env, signal, reason
		}
	}
	return http.StatusOK, tenant, env, signal, "ok"
}

// ingestPath is the request path without the authz prefix and the account
// class's path segment, always starting with "/".
func (s *Server) ingestPath(r *http.Request) string {
	path := strings.TrimPrefix(r.URL.Path, s.cfg.PathPrefix)
	if p := s.cfg.Class.Path; p != "" && strings.HasPrefix(path, p+"/") {
		path = path[len(p):]
	}
	if path == "" || path[0] != '/' {
		path = "/" + path
	}
	return path
}

// identify resolves the bearer token to its tenant and environment.
func (s *Server) identify(r *http.Request) (tenant, env string, code int, reason string) {
	ctx := r.Context()
	ip, now := clientAddr(r, s.cfg.XFFHops), s.now()
	blocked := s.bad.blocked(ip, now)
	plain, ok := tokens.FromAuthorization(r.Header.Get("Authorization"))
	if !ok {
		if blocked {
			return "", "", http.StatusTooManyRequests, "bad_keys"
		}
		s.bad.fail(ip, now)
		return "", "", http.StatusUnauthorized, "no_token"
	}
	tokenKey := keys.Token(tokens.Hash(plain))
	if blocked {
		// Over the allowance: only keys the cache knows go on.
		if v, ok := s.vals.Peek(tokenKey); !ok || v == "" {
			return "", "", http.StatusTooManyRequests, "bad_keys"
		}
	}
	tenant, err := s.get(ctx, tokenKey)
	if err != nil {
		return "", "", http.StatusServiceUnavailable, "unavailable"
	}
	if tenant == "" {
		s.bad.fail(ip, now)
		return "", "", http.StatusUnauthorized, "unknown_token"
	}
	env, err = s.get(ctx, tokenKey+envSuffix)
	if err != nil {
		return tenant, "", http.StatusServiceUnavailable, "unavailable"
	}
	if env == "" {
		env = signals.DefaultEnvironment
	}
	return tenant, env, 0, ""
}

// checkAccount refuses accounts that are not ingesting: status, the events
// switch and a quota flag set by the usage pipeline.
func (s *Server) checkAccount(ctx context.Context, tenant string, signal signals.Signal) (int, string) {
	status, err := s.get(ctx, keys.TenantStatus(tenant))
	if err != nil {
		return http.StatusServiceUnavailable, "unavailable"
	}
	// A valid token without a status means Redis is still being reconciled
	// (e.g. right after a restart): answer 503 so SDKs retry instead of dropping data.
	if status == "" {
		return http.StatusServiceUnavailable, "status_pending"
	}
	// Grace keeps ingestion working (docs/architecture.md#tenant-lifecycle-gitops).
	if status != "active" && status != "grace" {
		// "pending" is an account whose email is not verified yet (no stack);
		// status_pending already names the 503 above, so it gets its own reason.
		if status == "pending" {
			return http.StatusForbidden, "email_unverified"
		}
		return http.StatusForbidden, "status_" + status
	}
	if s.cfg.Class.Has(tenant) {
		if code, reason := s.checkDeadline(ctx, tenant); code != 0 {
			return code, reason
		}
	}
	if signal == signals.Events {
		// Events need the tenant's ClickHouse; without it the consumer would retry forever.
		on, err := s.get(ctx, keys.TenantEvents(tenant))
		if err != nil {
			return http.StatusServiceUnavailable, "unavailable"
		}
		if on != "1" {
			return http.StatusForbidden, "events_disabled"
		}
	}
	quota, err := s.get(ctx, keys.Quota(tenant, string(signal)))
	if err != nil {
		return http.StatusServiceUnavailable, "unavailable"
	}
	if quota != "" {
		return http.StatusTooManyRequests, quota
	}
	return 0, ""
}

// checkDeadline refuses an account of the class past its deadline, from the
// same Redis key tenant-router's gate reads, before the body is decoded:
// between the deadline and the edition marking the account removed the
// status is still active, and without this check an empty or invalid body
// got a 400 instead of the 403 that says why. A missing or malformed key
// goes on to checkClass, whose ClassAdmission holds the durable record.
func (s *Server) checkDeadline(ctx context.Context, tenant string) (int, string) {
	raw, err := s.get(ctx, keys.TenantDeadline(tenant))
	if err != nil {
		return http.StatusServiceUnavailable, "unavailable"
	}
	deadline, err := strconv.ParseInt(raw, 10, 64)
	if raw == "" || err != nil {
		return 0, ""
	}
	if s.now().UnixMilli() >= deadline {
		return http.StatusForbidden, "deadline_passed"
	}
	return 0, ""
}

// quota asks the edition's Limits about the tenant, with the plan id the
// API mirrors in Redis. A plan the Limits does not know falls back to the
// default one ("" plan), as before the extension point existed.
func (s *Server) quota(ctx context.Context, tenant string) edition.Quota {
	planID, _ := s.get(ctx, keys.TenantPlan(tenant))
	q, err := edition.QuotaOf(ctx, s.cfg.Limits, edition.Account{ID: tenant, Plan: planID})
	if err != nil {
		q, _ = edition.QuotaOf(ctx, s.cfg.Limits, edition.Account{ID: tenant})
	}
	return q
}

// checkRate applies the organization's request rate, split across the
// replicas. 0 turns the guard off.
func (s *Server) checkRate(tenant string, q edition.Quota) (int, string) {
	if q.RateLimitRPS <= 0 {
		return 0, ""
	}
	rps := float64(q.RateLimitRPS) / float64(s.replicas())
	if !s.lim.allow(tenant, rps, s.now()) {
		return http.StatusTooManyRequests, "rate_limit"
	}
	return 0, ""
}

// checkClass asks the edition's ClassAdmission to admit the decoded body of
// an account of the class.
func (s *Server) checkClass(r *http.Request, tenant string, signal signals.Signal) (int, string) {
	ctx := r.Context()
	if signal == signals.Sessions {
		return http.StatusForbidden, "class_signal"
	}
	if s.cfg.ClassAdmission == nil {
		return http.StatusServiceUnavailable, "unavailable"
	}
	n, err := decodedSize(r, signal)
	if lim, ok := errors.AsType[limitError](err); ok {
		return http.StatusBadRequest, "limit_" + lim.Rule
	}
	if err != nil || n == 0 {
		return http.StatusBadRequest, "class_body"
	}
	return s.cfg.ClassAdmission.Admit(ctx, tenant, signal, n)
}

// checkAdmission meters the payload and asks the admission pool for room.
func (s *Server) checkAdmission(r *http.Request, tenant string, signal signals.Signal) (int, string) {
	ctx := r.Context()
	select {
	case s.meter <- struct{}{}:
	case <-ctx.Done():
		return http.StatusServiceUnavailable, "unavailable"
	}
	n, err := meteredAmount(r, signal)
	<-s.meter
	if lim, ok := errors.AsType[limitError](err); ok {
		return http.StatusBadRequest, "limit_" + lim.Rule
	}
	if err != nil {
		return http.StatusBadRequest, "invalid_payload"
	}
	allowed, err := s.adm.Admit(ctx, tenant, signal, n)
	if errors.Is(err, edition.ErrInactive) {
		return http.StatusForbidden, "status_inactive"
	}
	if err != nil {
		return http.StatusServiceUnavailable, "unavailable"
	}
	if !allowed {
		// The pool never stops on volume; this is the per-day rate
		// ceiling that protects the other accounts on the cluster.
		reason := "daily_ceiling"
		if signal == signals.Metrics {
			reason = "metric_frequency"
		}
		return http.StatusTooManyRequests, reason
	}
	return 0, ""
}

// checkPayload holds the body to the ingestion limits without metering it
// (no admission: the community edition).
func (s *Server) checkPayload(r *http.Request, signal signals.Signal) (int, string) {
	ctx := r.Context()
	select {
	case s.meter <- struct{}{}:
	case <-ctx.Done():
		return http.StatusServiceUnavailable, "unavailable"
	}
	_, err := meteredAmount(r, signal)
	<-s.meter
	if lim, ok := errors.AsType[limitError](err); ok {
		return http.StatusBadRequest, "limit_" + lim.Rule
	}
	if err != nil {
		return http.StatusBadRequest, "invalid_payload"
	}
	return 0, ""
}

// limiter is a per-tenant token bucket, local to each replica.
type limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
}

type bucket struct {
	tokens float64
	last   time.Time
}

func newLimiter() *limiter { return &limiter{buckets: map[string]*bucket{}} }

func (l *limiter) allow(key string, rps float64, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	burst := rps * 2
	b, ok := l.buckets[key]
	if !ok {
		b = &bucket{tokens: burst, last: now}
		l.buckets[key] = b
	}
	b.tokens = min(burst, b.tokens+now.Sub(b.last).Seconds()*rps)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// decodedSize counts decoded bytes, so compression cannot bypass an
// allowance. The edge buffers at most 4 MiB; decoding is bounded at 32 MiB.
// OTLP signals are also held to the ingestion limits (limits.go).
func decodedSize(r *http.Request, signal signals.Signal) (int64, error) {
	if signal == signals.Logs || signal == signals.Traces || signal == signals.Metrics {
		b, err := decoded(r.Body, r.Header.Get("Content-Encoding"))
		if err != nil {
			return 0, err
		}
		if _, err := meteredBytes(b, r.Header.Get("Content-Type"), r.Header.Get("Grpc-Encoding"), signal); err != nil {
			return 0, err
		}
		return int64(len(b)), nil
	}
	var body io.Reader = r.Body
	switch strings.ToLower(r.Header.Get("Content-Encoding")) {
	case "", "identity":
	case "gzip":
		gz, err := gzip.NewReader(body)
		if err != nil {
			return 0, err
		}
		defer gz.Close()
		body = gz
	default:
		return 0, errors.New("unsupported content encoding")
	}
	n, err := io.Copy(io.Discard, io.LimitReader(body, (32<<20)+1))
	if n > 32<<20 {
		return 0, errors.New("decoded request exceeds 32 MiB")
	}
	return n, err
}
