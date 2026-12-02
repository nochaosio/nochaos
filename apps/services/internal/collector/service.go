// Package collector is the ingestion service of real user monitoring: it
// takes rrweb batches from the browser SDK on the ingest host (behind Envoy
// and authz, like OTLP), derives the signals the product searches on,
// stores the events in object storage and folds the aggregates into the
// PostgreSQL index.
//
// The write order is deliberate: the chunk goes to the bucket before the
// index row is updated. A crash in between leaves an orphaned chunk,
// harmless and reclaimed by retention; the reverse would leave a row that
// promises data the bucket does not have, which a user experiences as a
// replay that opens and silently fails to play.
package collector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Errors the HTTP layer maps to status codes.
var (
	ErrInvalid        = errors.New("invalid batch")
	ErrNoFullSnapshot = errors.New("the first batch of a session must contain a full snapshot (rrweb event type 2)")
	ErrSessionClosed  = errors.New("session is already closed")
	ErrSessionTooBig  = errors.New("session storage cap reached")
	ErrQuota          = errors.New("session storage quota of the plan reached")
)

// Config bounds what one request may cost.
type Config struct {
	MaxEvents    int // events per batch
	MaxBodyBytes int64
	// PlanTTL is how long a tenant's plan is cached (plan changes are rare,
	// and the plan is read from PostgreSQL on every miss).
	PlanTTL time.Duration
	// UsageFlush is how often ingested bytes are folded into the usage tables.
	UsageFlush time.Duration
	// Limits answers what each tenant may record: the community edition
	// passes edition.NoLimits (replay on, no storage quota). Nil: the
	// community default.
	Limits edition.Limits
	// PlanLimits, when set, is asked with the tenant's plan id (TenantPlans)
	// instead of Limits, and its answer cached for PlanTTL (an edition's
	// limits per plan, docs/editions.md).
	PlanLimits edition.Limits
}

func (c *Config) defaults() {
	if c.MaxEvents <= 0 {
		c.MaxEvents = 5000
	}
	if c.MaxBodyBytes <= 0 {
		c.MaxBodyBytes = 8 << 20
	}
	if c.PlanTTL <= 0 {
		c.PlanTTL = 10 * time.Second
	}
	if c.UsageFlush <= 0 {
		c.UsageFlush = 5 * time.Second
	}
}

// TenantPlans resolves a tenant's plan id; the store's Tenant lookup in
// production, a map in tests.
type TenantPlans interface {
	TenantPlan(ctx context.Context, tenant string) (string, error)
}

// ReplayAlways is optionally implemented by TenantPlans: a tenant it reports
// keeps the DOM recording whatever its plan says: an account owned by a
// shared read-only user (users.read_only), so its visitors can play its
// sessions.
type ReplayAlways interface {
	ReplayAlways(ctx context.Context, tenant string) bool
}

type Service struct {
	cfg   Config
	db    *rumstore.Store
	obj   objstore.Store
	tp    TenantPlans
	m     *metrics.Registry
	mx    collectorMetrics
	log   *slog.Logger
	now   func() time.Time
	plans *planCache
	usage *usageMeter
	// storage caches the stored bytes per tenant for the plan quota.
	storage *storageCache
}

func New(cfg Config, db *rumstore.Store, obj objstore.Store, tp TenantPlans, m *metrics.Registry, log *slog.Logger) *Service {
	cfg.defaults()
	s := &Service{cfg: cfg, db: db, obj: obj, tp: tp, m: m, mx: newCollectorMetrics(m), log: log, now: time.Now}
	s.plans = newPlanCache(cfg.PlanTTL, s.nowFn, tp.TenantPlan, cfg.PlanLimits)
	if r, ok := tp.(ReplayAlways); ok {
		s.plans.replayAlways = r.ReplayAlways
	}
	s.usage = &usageMeter{db: db, acc: map[string]*usageAcc{}}
	s.storage = newStorageCache(db, cfg.PlanTTL, s.nowFn)
	return s
}

func (s *Service) nowFn() time.Time { return s.now() }

// Run flushes usage until ctx is done. Call it once per process, and call
// Flush once the server has drained.
func (s *Service) Run(ctx context.Context) {
	t := time.NewTicker(s.cfg.UsageFlush)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.usage.flush(ctx, s.log)
		}
	}
}

// Flush writes the usage accumulated so far.
func (s *Service) Flush(ctx context.Context) { s.usage.flush(ctx, s.log) }

// Caller is what the edge established about the request.
type Caller struct {
	TenantID    string
	Environment string
	Country     string
	UserAgent   string
}

// MetaIn is the optional metadata a client sends with the first batch.
type MetaIn struct {
	SDK        string            `json:"sdk"`
	SDKVersion string            `json:"sdk_version"`
	StartedAt  *time.Time        `json:"started_at"`
	User       *rum.User         `json:"user"`
	Client     *ClientIn         `json:"client"`
	EntryURL   string            `json:"entry_url"`
	Attributes map[string]string `json:"attributes"`
}

// ClientIn is the client-declared environment. Browser and OS are not
// accepted from the client: they come from the user agent.
type ClientIn struct {
	UserAgent string     `json:"user_agent"`
	Screen    rum.Screen `json:"screen"`
	Language  string     `json:"language"`
	Timezone  string     `json:"timezone"`
}

// EventsIn is the body of POST /v1/rum/events.
type EventsIn struct {
	SessionID string            `json:"session_id"`
	Seq       int               `json:"seq"`
	Events    []json.RawMessage `json:"events"`
	Meta      *MetaIn           `json:"meta,omitempty"`
	Markers   []rum.Marker      `json:"markers,omitempty"`
}

// EventsOut is the acknowledgement.
type EventsOut struct {
	SessionID string `json:"session_id"`
	Seq       int    `json:"seq"`
	Accepted  int    `json:"accepted"`
	Duplicate bool   `json:"duplicate"`
	NextSeq   int    `json:"next_seq"`
	Replay    bool   `json:"replay"`
}

// Ingest accepts one batch of events.
func (s *Service) Ingest(ctx context.Context, c Caller, in *EventsIn) (*EventsOut, error) {
	if err := s.validate(in); err != nil {
		return nil, err
	}
	batch, err := rum.ParseBatch(in.Events)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	// A session that does not begin with a full snapshot can never be
	// replayed; rejecting it keeps unplayable garbage out of the bucket.
	if in.Seq == 1 && !batch.HasFullSnapshot {
		return nil, ErrNoFullSnapshot
	}
	plan := s.entitlement(ctx, c.TenantID)
	if err := checkClock(s.now(), plan, batch); err != nil {
		return nil, err
	}
	state, err := s.resolve(ctx, c, plan, in, batch)
	if err != nil {
		return nil, err
	}
	// Idempotency: a retried batch is acknowledged, not stored twice. The
	// SDK retries aggressively on flaky networks, so this is a hot path. A
	// batch below next_seq is new when a later one overtook it:
	// only the ones already applied are duplicates. ApplyFlush repeats the
	// check atomically for two copies racing past this one.
	duplicate := func() *EventsOut {
		return &EventsOut{SessionID: in.SessionID, Seq: in.Seq, Duplicate: true, NextSeq: state.NextSeq, Replay: state.Replay}
	}
	if state.Seen(in.Seq) {
		return duplicate(), nil
	}
	if state.Status != rum.StatusActive {
		return nil, ErrSessionClosed
	}
	if age := s.now().Sub(state.StartedAt); age > time.Duration(plan.RUM.MaxSessionHours)*time.Hour {
		return nil, ErrSessionClosed
	}
	if state.Replay && state.SizeBytes >= plan.RUM.MaxSessionBytes {
		return nil, ErrSessionTooBig
	}
	if state.Replay {
		if used := s.storage.get(ctx, c.TenantID); used >= plan.StorageBytes {
			s.mx.rejectedQuota.Inc()
			return nil, ErrQuota
		}
	}

	analysis := batch.Analyse(state.StartedAt.UnixMilli())
	analysis.MergeClientMarkers(in.Markers)

	lastEventAt := time.UnixMilli(batch.EndTS).UTC()
	flush := rumstore.Flush{
		TenantID: c.TenantID, SessionID: in.SessionID, Environment: c.Environment, Seq: in.Seq,
		LastEventAt: lastEventAt, DurationMs: lastEventAt.Sub(state.StartedAt).Milliseconds(),
		EventsAdded: len(batch.Events),
		// A jump in the sequence (an overtaken or dropped batch) is recorded
		// by ApplyFlush; has_gaps stays true until the missing batches
		// arrive, so the UI warns only while the replay is really lossy.
		URLs: analysis.URLs, Markers: analysis.Markers, Counters: analysis.Counters,
		Vitals: analysis.Vitals, PageViews: analysis.PageViews,
	}
	if analysis.ExitURL != "" {
		exit := analysis.ExitURL
		flush.ExitURL = &exit
	}
	if in.Meta != nil && in.Meta.User != nil {
		u := rum.NormalizeUser(*in.Meta.User)
		flush.User = &u
	}
	if in.Meta != nil {
		flush.Attributes = rum.ClampAttributes(in.Meta.Attributes)
	}

	var stored int64
	if state.Replay {
		eventsJSON, err := json.Marshal(in.Events)
		if err != nil {
			return nil, fmt.Errorf("re-encode events: %w", err)
		}
		key := objstore.ChunkKey(c.TenantID, in.SessionID, state.StartedAt, in.Seq)
		size, err := s.obj.PutChunk(ctx, key, eventsJSON, objstore.ChunkMeta{SessionID: in.SessionID, Seq: in.Seq, Events: len(batch.Events), StartTS: batch.StartTS, EndTS: batch.EndTS})
		if err != nil {
			s.mx.rejectedObjstore.Inc()
			return nil, fmt.Errorf("store chunk: %w", err)
		}
		stored = size
		flush.SizeAdded = size
		flush.Chunk = &rum.ChunkRef{Seq: in.Seq, Key: key, Events: len(batch.Events), StartTS: batch.StartTS, EndTS: batch.EndTS, SizeBytes: size}
	}
	if err := s.db.ApplyFlush(ctx, flush); err != nil {
		if errors.Is(err, rumstore.ErrDuplicate) {
			// The chunk key is per sequence number, so the object just
			// written is the same content the first copy wrote.
			return duplicate(), nil
		}
		return nil, fmt.Errorf("update index: %w", err)
	}
	s.usage.add(c.TenantID, stored, int64(len(batch.Events)))
	s.storage.add(c.TenantID, stored)
	s.mx.events.Add(int64(len(batch.Events)))
	s.mx.bytes.Add(stored)
	return &EventsOut{SessionID: in.SessionID, Seq: in.Seq, Accepted: len(batch.Events), NextSeq: in.Seq + 1, Replay: state.Replay}, nil
}

// MaxClockAhead is how far ahead of the server clock an event may be. A
// few minutes absorb an ordinary skew; beyond that the date is wrong or
// forged, and a session dated in the future is invisible in every period
// and never expires.
const MaxClockAhead = 5 * time.Minute

// checkClock refuses a batch the client clock dates outside what the index
// can hold: ahead of the server, or older than the plan's session retention.
// The replay is measured against these timestamps, so they are refused
// rather than rewritten.
func checkClock(now time.Time, plan entitlement, b *rum.Batch) error {
	if ahead := time.UnixMilli(b.EndTS).Sub(now); ahead > MaxClockAhead {
		return fmt.Errorf("%w: event timestamps are %s ahead of the server clock (at most %s accepted)", ErrInvalid, ahead.Round(time.Second), MaxClockAhead)
	}
	if days := plan.RetentionDays; days > 0 && now.Sub(time.UnixMilli(b.StartTS)) > time.Duration(days)*24*time.Hour {
		return fmt.Errorf("%w: event timestamps are older than the %d-day session retention", ErrInvalid, days)
	}
	return nil
}

func (s *Service) validate(in *EventsIn) error {
	switch {
	case !rum.ValidID(in.SessionID):
		return fmt.Errorf("%w: session_id must match [A-Za-z0-9_-]{8,64}", ErrInvalid)
	case in.Seq < 1:
		return fmt.Errorf("%w: seq must be >= 1", ErrInvalid)
	case len(in.Events) == 0:
		return fmt.Errorf("%w: events must not be empty", ErrInvalid)
	case len(in.Events) > s.cfg.MaxEvents:
		return fmt.Errorf("%w: batch of %d events exceeds the limit of %d", ErrInvalid, len(in.Events), s.cfg.MaxEvents)
	}
	return nil
}

// resolve loads the session state, creating the session on its first batch.
func (s *Service) resolve(ctx context.Context, c Caller, plan entitlement, in *EventsIn, batch *rum.Batch) (*rumstore.State, error) {
	state, err := s.db.GetState(ctx, c.TenantID, in.SessionID)
	if err == nil {
		return state, nil
	}
	if !errors.Is(err, rumstore.ErrNotFound) {
		return nil, fmt.Errorf("load session: %w", err)
	}
	// Trust the batch's own first timestamp over a client-declared start:
	// it is what the replay offsets are measured against, and a client
	// clock can be arbitrarily wrong.
	startedAt := time.UnixMilli(batch.StartTS).UTC()
	// A session already past its maximum age would be refused right after
	// being created, leaving a row nobody can ever add to: refuse it first.
	if s.now().Sub(startedAt) > time.Duration(plan.RUM.MaxSessionHours)*time.Hour {
		return nil, ErrSessionClosed
	}
	n := rumstore.NewSession{
		TenantID: c.TenantID, SessionID: in.SessionID, Environment: c.Environment,
		StartedAt: startedAt, LastEventAt: time.UnixMilli(batch.EndTS).UTC(),
		User: rum.User{Anonymous: true}, Country: c.Country, Replay: plan.RUM.Replay,
	}
	if m := in.Meta; m != nil {
		n.Client.SDK = rum.Truncate(m.SDK, 64)
		n.Client.SDKVersion = rum.Truncate(m.SDKVersion, 32)
		n.EntryURL = rum.SanitizeURL(m.EntryURL)
		n.Attributes = rum.ClampAttributes(m.Attributes)
		if m.User != nil {
			n.User = rum.NormalizeUser(*m.User)
		}
		if m.Client != nil {
			n.Client.UserAgent = rum.Truncate(m.Client.UserAgent, 512)
			n.Client.Screen = m.Client.Screen
			n.Client.Language = rum.Truncate(m.Client.Language, 32)
			n.Client.Timezone = rum.Truncate(m.Client.Timezone, 64)
		}
	}
	if n.Client.UserAgent == "" {
		n.Client.UserAgent = rum.Truncate(c.UserAgent, 512)
	}
	ua := rum.ParseUserAgent(n.Client.UserAgent)
	n.Client.Browser, n.Client.BrowserVersion, n.Client.OS, n.Client.OSVersion, n.Client.DeviceType = ua.Browser, ua.BrowserVersion, ua.OS, ua.OSVersion, ua.DeviceType
	// The rrweb meta event carries the true recorded viewport; prefer it
	// over the client's self-report, since the replay is scaled to it.
	if viewport, url := batch.FirstPage(); viewport != nil {
		n.Client.Screen = *viewport
		if n.EntryURL == "" {
			n.EntryURL = url
		}
	}
	state, err = s.db.EnsureSession(ctx, n)
	if err != nil {
		return nil, fmt.Errorf("create session: %w", err)
	}
	s.mx.sessionsCreated(state.Replay).Inc()
	return state, nil
}

// CloseIn is the body of the close endpoint.
type CloseIn struct {
	ExitURL string `json:"exit_url"`
}

// Close finalises a session. Closing twice is what happens when a browser
// fires both pagehide and visibilitychange, so an already closed session
// is not an error.
func (s *Service) Close(ctx context.Context, c Caller, sessionID string, in *CloseIn) error {
	if !rum.ValidID(sessionID) {
		return fmt.Errorf("%w: invalid session id", ErrInvalid)
	}
	exit := ""
	if in != nil {
		exit = rum.SanitizeURL(in.ExitURL)
	}
	err := s.db.Close(ctx, c.TenantID, sessionID, rum.StatusClosed, s.now().UTC(), exit)
	if err != nil && !errors.Is(err, rumstore.ErrNotFound) {
		return fmt.Errorf("close session: %w", err)
	}
	return nil
}

// IdentifyIn attaches a user to an in-flight session.
type IdentifyIn struct {
	SessionID string   `json:"session_id"`
	User      rum.User `json:"user"`
}

func (s *Service) Identify(ctx context.Context, c Caller, in *IdentifyIn) error {
	if !rum.ValidID(in.SessionID) {
		return fmt.Errorf("%w: invalid session id", ErrInvalid)
	}
	u := rum.NormalizeUser(in.User)
	if u.Anonymous {
		return fmt.Errorf("%w: user must carry an id or an email", ErrInvalid)
	}
	err := s.db.UpdateIdentity(ctx, c.TenantID, in.SessionID, u)
	if errors.Is(err, rumstore.ErrNotFound) {
		return fmt.Errorf("%w: unknown session", ErrInvalid)
	}
	return err
}

// entitlement is what a tenant may record: replay and its bounds, the
// sessions storage share and retention. A limit of none is one nothing
// reaches.
type entitlement struct {
	ID            string // the plan it comes from ("" in community)
	RUM           edition.RUM
	StorageBytes  int64
	RetentionDays int // 0: not limited
}

// entitlement is what the tenant may record: from its plan (PlanLimits, the
// cloud) or from the edition's Limits.
func (s *Service) entitlement(ctx context.Context, tenant string) entitlement {
	if s.cfg.PlanLimits != nil {
		return s.plans.get(ctx, tenant)
	}
	q, err := edition.QuotaOf(ctx, s.cfg.Limits, edition.Account{ID: tenant})
	if err != nil {
		q = edition.Quota{}
	}
	return planFromQuota(q)
}

// planFromQuota expresses a quota as what the collector reads; a zero
// limit (none) becomes one nothing reaches.
func planFromQuota(q edition.Quota) entitlement {
	unlimited := func(v, none int64) int64 {
		if v <= 0 {
			return none
		}
		return v
	}
	return entitlement{
		ID: q.Plan,
		RUM: edition.RUM{
			Replay:          q.RUM.Replay,
			MaxSessionBytes: unlimited(q.RUM.MaxSessionBytes, math.MaxInt64),
			MaxSessionHours: int(unlimited(int64(q.RUM.MaxSessionHours), 24*365*100)),
		},
		StorageBytes:  unlimited(q.Storage(edition.Sessions), math.MaxInt64),
		RetentionDays: q.Retention(edition.Sessions),
	}
}

// cacheBound caps the plan and storage caches (one entry per tenant).
const cacheBound = 10_000

type planCache struct {
	now    func() time.Time
	lookup func(ctx context.Context, tenant string) (string, error)
	// replayAlways, when set, turns the recording on for the tenants it names.
	replayAlways func(ctx context.Context, tenant string) bool
	// limits answers the entitlement of a plan id.
	limits edition.Limits
	// c holds pointers so a hit copies the entitlement once; a cached one
	// is never modified.
	c *ttlcache.Cache[*entitlement]
}

// errUnknownPlan makes a plan id the catalog does not know a failed lookup,
// so the last known plan is kept, as on any other error.
var errUnknownPlan = errors.New("unknown plan")

func newPlanCache(ttl time.Duration, now func() time.Time, lookup func(context.Context, string) (string, error), limits edition.Limits) *planCache {
	p := &planCache{now: now, lookup: lookup, limits: limits}
	p.c = ttlcache.New(ttlcache.Options[*entitlement]{
		TTL: ttl, Stale: ttlcache.Forever, MaxEntries: cacheBound,
		Now: func() time.Time { return p.now() },
		Load: func(ctx context.Context, tenant string) (*entitlement, error) {
			id, err := p.lookup(ctx, tenant)
			if err != nil {
				return nil, err
			}
			q, err := edition.QuotaOf(ctx, p.limits, edition.Account{ID: tenant, Plan: id})
			if err != nil || id == "" {
				return nil, errUnknownPlan
			}
			plan := planFromQuota(q)
			if p.replayAlways != nil && p.replayAlways(ctx, tenant) {
				plan.RUM.Replay = true
			}
			return &plan, nil
		},
	})
	return p
}

// get returns the tenant's plan, or the default plan when the lookup
// fails: ingestion must not stop because the plan could not be read, and
// the default is the most conservative entitlement. A plan once known is
// kept (stale beats the default) until a lookup succeeds again.
func (p *planCache) get(ctx context.Context, tenant string) entitlement {
	plan, err := p.c.Get(ctx, tenant)
	if err != nil {
		q, _ := edition.QuotaOf(ctx, p.limits, edition.Account{ID: tenant}) // the default plan
		def := planFromQuota(q)
		def.RUM.Replay = false // no recording without a confirmed entitlement
		return def
	}
	return *plan
}

// storageCache keeps the bytes a tenant holds, refreshed from the index
// every ttl and advanced locally in between, so the plan quota is checked
// on every batch without a sum per request.
type storageCache struct {
	c *ttlcache.Cache[int64]
}

func newStorageCache(db *rumstore.Store, ttl time.Duration, now func() time.Time) *storageCache {
	return &storageCache{c: ttlcache.New(ttlcache.Options[int64]{
		TTL: ttl, Stale: ttlcache.Forever, MaxEntries: cacheBound, Now: now,
		Load: func(ctx context.Context, tenant string) (int64, error) {
			var n int64
			err := db.DB.QueryRow(ctx, `SELECT coalesce(sum(size_bytes), 0) FROM rum_sessions WHERE tenant_id = $1`, tenant).Scan(&n)
			return n, err
		},
	})}
}

// get returns the stored bytes; the last known value when the query fails,
// or 0 when there is none: the batch goes through, and the API's quota
// loop is the backstop.
func (c *storageCache) get(ctx context.Context, tenant string) int64 {
	n, err := c.c.Get(ctx, tenant)
	if err != nil {
		return 0
	}
	return n
}

func (c *storageCache) add(tenant string, n int64) {
	c.c.Update(tenant, func(b int64) int64 { return b + n })
}

type usageAcc struct{ bytes, items int64 }

// usageMeter folds ingested bytes and events per tenant and writes them to
// the usage tables in one statement per tenant and flush, instead of two
// writes per batch on the hot path.
type usageMeter struct {
	db  *rumstore.Store
	mu  sync.Mutex
	acc map[string]*usageAcc
}

func (u *usageMeter) add(tenant string, bytes, items int64) {
	u.mu.Lock()
	a := u.acc[tenant]
	if a == nil {
		a = &usageAcc{}
		u.acc[tenant] = a
	}
	a.bytes += bytes
	a.items += items
	u.mu.Unlock()
}

func (u *usageMeter) flush(ctx context.Context, log *slog.Logger) {
	u.mu.Lock()
	pending := u.acc
	u.acc = map[string]*usageAcc{}
	u.mu.Unlock()
	now := time.Now()
	for tenant, a := range pending {
		if err := u.db.AddUsage(ctx, tenant, now, a.bytes, a.items); err != nil {
			// Put it back: usage counts must not be lost to a
			// transient database error.
			u.mu.Lock()
			if cur := u.acc[tenant]; cur != nil {
				cur.bytes += a.bytes
				cur.items += a.items
			} else {
				u.acc[tenant] = a
			}
			u.mu.Unlock()
			log.Warn("usage flush", "tenant", tenant, "err", err)
		}
	}
}
