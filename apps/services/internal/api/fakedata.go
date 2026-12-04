package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/loadgen"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Fake data: an admin turns on, for a while, realistic demo telemetry of
// every kind (traces, logs, metrics, events, hosts and Kubernetes, browser
// sessions, AI traces) into one environment of the account, to try the
// platform without instrumenting anything. The generator is
// internal/loadgen; it sends through the real ingestion path with an API key
// of its own, created when the run starts and revoked when it ends.
//
// The run lives in Redis (keys.FakeData, expiring with the run), so any API
// replica answers for it and one of them, holding keys.FakeDataLock, sends.
// keys.FakeDataToken never expires: the key is revoked however the run ends
// (stopped, expired, the API restarted meanwhile).

// fakeRate is one choice of volume.
type fakeRate struct {
	rps          float64 // trace requests per second, each with tracesPerReq traces
	tracesPerReq int
	rumPerMin    int
	llmPerMin    int
}

// Measured as the portal's Data ingestion counts them (spans + log records
// + metric points + events a second; hosts and Kubernetes add about 20
// metric points a second at any volume): low ~30 items/s, medium ~100,
// high ~1k. The portal shows these numbers (FakeData.jsx RATES).
var fakeRates = map[string]fakeRate{
	"low":    {rps: 0.2, tracesPerReq: 5, rumPerMin: 1, llmPerMin: 2},
	"medium": {rps: 1, tracesPerReq: 8, rumPerMin: 3, llmPerMin: 6},
	"high":   {rps: 4, tracesPerReq: 25, rumPerMin: 6, llmPerMin: 12},
}

// fakeDurations: how long a run may last, in minutes; 0 runs until turned
// off.
var fakeDurations = map[int]bool{15: true, 60: true, 240: true, 0: true}

const (
	fakeTick    = 5 * time.Second
	fakeLockTTL = 15 * time.Second
)

// fakeRuns are the runs this replica sends.
type fakeRuns struct {
	mu   sync.Mutex
	runs map[string]*fakeRun
	id   string // this replica, in the lock
}

type fakeRun struct {
	token  string
	cancel context.CancelFunc
}

// fakeDataRoutes: community edition only (an organization of a managed
// service has its own quotas to spend).
func (s *Server) fakeDataRoutes(rt routes) {
	if s.publicSignup() {
		return
	}
	rt.authed("GET /api/fake-data", s.fakeDataGet)
	rt.authed("PUT /api/fake-data", s.fakeDataStart) // admin (roles.go default)
	rt.authed("DELETE /api/fake-data", s.fakeDataStop)
}

func (s *Server) fakeDataState(ctx context.Context, tenant string) (map[string]any, error) {
	out := map[string]any{"available": s.cfg.FakeDataEndpoint != "", "on": false}
	vals, err := s.rdb.HGetAll(ctx, keys.FakeData(tenant)).Result()
	if err != nil {
		return nil, err
	}
	until, _ := strconv.ParseInt(vals["until"], 10, 64)
	if len(vals) > 0 && (until == 0 || until > time.Now().Unix()) {
		out["on"] = true
		out["rate"] = vals["rate"]
		out["environment"] = vals["env"]
		out["started_by"] = vals["by"]
		if until > 0 {
			out["until"] = time.Unix(until, 0).UTC().Format(time.RFC3339)
		} else {
			out["always"] = true // until someone turns it off
		}
	}
	return out, nil
}

func (s *Server) fakeDataGet(w http.ResponseWriter, r *http.Request, sess Session) {
	out, err := s.fakeDataState(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

type fakeDataReq struct {
	Rate        string `json:"rate"`
	Minutes     int    `json:"minutes"`
	Environment string `json:"environment"`
}

// fakeDataStart turns fake data on, or replaces the run that is on.
func (s *Server) fakeDataStart(w http.ResponseWriter, r *http.Request, sess Session) {
	if s.cfg.FakeDataEndpoint == "" {
		writeError(w, http.StatusNotImplemented, "fake data is not configured on this installation (FAKE_DATA_ENDPOINT)")
		return
	}
	var req fakeDataReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, ok := fakeRates[req.Rate]; !ok {
		writeError(w, http.StatusBadRequest, "rate must be low, medium or high")
		return
	}
	if !fakeDurations[req.Minutes] {
		writeError(w, http.StatusBadRequest, "minutes must be 15, 60 or 240, or 0 to run until turned off")
		return
	}
	if req.Environment == "" {
		writeError(w, http.StatusBadRequest, "environment is required")
		return
	}
	ctx := r.Context()
	// One run per account: a new one replaces the one that is on.
	if err := s.fakeDataEnd(ctx, sess.TenantID); err != nil {
		s.internalError(w, err)
		return
	}
	tok, plain, err := s.store.CreateToken(ctx, sess.TenantID, req.Environment)
	switch {
	case errors.Is(err, store.ErrEnvUnknown):
		writeError(w, http.StatusBadRequest, "unknown environment: "+req.Environment)
		return
	case errors.Is(err, store.ErrTokenLimit):
		writeError(w, http.StatusConflict, "the environment "+req.Environment+" already has 3 API keys and fake data needs one of its own: revoke one in API keys, or pick another environment")
		return
	case errors.Is(err, store.ErrTenantInactive):
		writeError(w, http.StatusForbidden, err.Error())
		return
	case err != nil:
		s.internalError(w, err)
		return
	}
	if err := s.state.PutToken(ctx, tok.Hash, sess.TenantID, tok.Environment); err != nil {
		s.log.Warn("redis put token", "err", err)
	}
	// until 0: no end, the run stays until turned off.
	var until int64
	if req.Minutes > 0 {
		until = time.Now().Add(time.Duration(req.Minutes) * time.Minute).Unix()
	}
	pipe := s.rdb.TxPipeline()
	pipe.Set(ctx, keys.FakeDataToken(sess.TenantID), tok.ID, 0)
	pipe.HSet(ctx, keys.FakeData(sess.TenantID), "rate", req.Rate, "env", req.Environment, "until", until,
		"token", plain, "token_id", tok.ID, "by", sess.Username)
	if until > 0 {
		pipe.ExpireAt(ctx, keys.FakeData(sess.TenantID), time.Unix(until, 0))
	}
	if _, err := pipe.Exec(ctx); err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "fake_data.start", auditTarget{Type: "environment", Label: req.Environment},
		map[string]any{"rate": req.Rate, "minutes": req.Minutes})
	// Start sending now rather than at the next tick.
	go func() { _ = s.fakeDataTick(context.WithoutCancel(ctx)) }()
	out, err := s.fakeDataState(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) fakeDataStop(w http.ResponseWriter, r *http.Request, sess Session) {
	if err := s.fakeDataEnd(r.Context(), sess.TenantID); err != nil {
		s.internalError(w, err)
		return
	}
	s.audit(r, sess, "fake_data.stop", auditTarget{Type: "fake_data"}, nil)
	w.WriteHeader(http.StatusNoContent)
}

// fakeDataEnd ends the account's run, if any, and revokes its key. The
// replica that sends sees the run gone at its next tick and stops.
func (s *Server) fakeDataEnd(ctx context.Context, tenant string) error {
	if err := s.rdb.Del(ctx, keys.FakeData(tenant)).Err(); err != nil {
		return err
	}
	id, err := s.rdb.Get(ctx, keys.FakeDataToken(tenant)).Result()
	if errors.Is(err, redis.Nil) {
		return nil
	}
	if err != nil {
		return err
	}
	hash, err := s.store.RevokeToken(ctx, tenant, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if hash != "" {
		if err := s.state.RevokeToken(ctx, hash); err != nil {
			s.log.Warn("redis revoke fake data key; reconcile will retry", "err", err)
		}
	}
	return s.rdb.Del(ctx, keys.FakeDataToken(tenant)).Err()
}

// fakeDataTick runs on every replica: it stops the local runs that ended,
// revokes the keys of runs that ended while nobody ran them, and starts the
// runs nobody sends.
func (s *Server) fakeDataTick(ctx context.Context) error {
	f := &s.fake
	f.mu.Lock()
	if f.runs == nil {
		f.runs, f.id = map[string]*fakeRun{}, randomHex(8)
	}
	local := make(map[string]*fakeRun, len(f.runs))
	for t, run := range f.runs {
		local[t] = run
	}
	f.mu.Unlock()

	// Local runs: still on, with the same key? Then keep the lock.
	for tenant, run := range local {
		token, err := s.rdb.HGet(ctx, keys.FakeData(tenant), "token").Result()
		if err != nil && !errors.Is(err, redis.Nil) {
			return err
		}
		if token != run.token {
			run.cancel() // stopped, expired or replaced
			continue
		}
		s.rdb.Expire(ctx, keys.FakeDataLock(tenant), fakeLockTTL)
	}

	iter := s.rdb.Scan(ctx, 0, keys.FakeDataToken("*"), 100).Iterator()
	for key := range iter.Vals(ctx) {
		tenant := key[len(keys.FakeDataToken("")):]
		vals, err := s.rdb.HGetAll(ctx, keys.FakeData(tenant)).Result()
		if err != nil {
			return err
		}
		if len(vals) == 0 { // the run ended: its key goes too
			if err := s.fakeDataEnd(ctx, tenant); err != nil {
				s.log.Warn("fake data end", "tenant", tenant, "err", err)
			}
			continue
		}
		if s.cfg.FakeDataEndpoint == "" {
			continue
		}
		f.mu.Lock()
		_, mine := f.runs[tenant]
		f.mu.Unlock()
		if mine {
			continue
		}
		ok, err := s.rdb.SetNX(ctx, keys.FakeDataLock(tenant), f.id, fakeLockTTL).Result()
		if err != nil || !ok {
			continue // another replica sends
		}
		s.fakeDataRun(tenant, vals)
	}
	return iter.Err()
}

// fakeDataRun sends one account's fake data until the run's end or a cancel.
func (s *Server) fakeDataRun(tenant string, vals map[string]string) {
	rate := fakeRates[vals["rate"]]
	until, _ := strconv.ParseInt(vals["until"], 10, 64)
	var ctx context.Context
	var cancel context.CancelFunc
	if until > 0 {
		ctx, cancel = context.WithDeadline(context.Background(), time.Unix(until, 0))
	} else {
		ctx, cancel = context.WithCancel(context.Background()) // until turned off
	}
	run := &fakeRun{token: vals["token"], cancel: cancel}
	f := &s.fake
	f.mu.Lock()
	f.runs[tenant] = run
	f.mu.Unlock()
	end := "turned off"
	if until > 0 {
		end = time.Unix(until, 0).UTC().Format(time.RFC3339)
	}
	s.log.Info("fake data on", "tenant", tenant, "rate", vals["rate"], "environment", vals["env"], "until", end)
	go func() {
		defer func() {
			cancel()
			f.mu.Lock()
			if f.runs[tenant] == run {
				delete(f.runs, tenant)
			}
			f.mu.Unlock()
			s.rdb.Del(context.Background(), keys.FakeDataLock(tenant))
			s.log.Info("fake data off", "tenant", tenant)
		}()
		loadgen.Run(ctx, loadgen.Options{
			Endpoint: s.cfg.FakeDataEndpoint, Tokens: []string{run.token}, Env: vals["env"],
			RPS: rate.rps, TracesPerReq: rate.tracesPerReq, Events: true, Infra: true,
			RUMPerMin: rate.rumPerMin, LLMPerMin: rate.llmPerMin,
		})
	}()
}
