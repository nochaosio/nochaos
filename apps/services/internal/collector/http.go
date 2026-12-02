package collector

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/httpkit"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Headers Envoy sets from the authz answer (a client's own values are
// overwritten at the edge, so they can be trusted here).
const (
	HeaderTenant = "x-tenant-id"
	HeaderEnv    = "x-oop-env"
)

// Handler serves the /v1/rum/ routes plus the probes.
func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	mux.HandleFunc("GET /readyz", s.ready)
	mux.Handle("GET /metrics", s.m)
	p := strings.TrimSuffix(signals.RUMPathPrefix, "/")
	mux.HandleFunc("POST "+p+"/events", s.withCaller(s.events))
	mux.HandleFunc("POST "+p+"/sessions/{id}/close", s.withCaller(s.close))
	mux.HandleFunc("POST "+p+"/identify", s.withCaller(s.identify))
	mux.HandleFunc("GET "+p+"/health", s.withCaller(func(w http.ResponseWriter, _ *http.Request, c Caller) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "tenant": c.TenantID, "environment": c.Environment})
	}))
	mux.HandleFunc("OPTIONS "+p+"/", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	return cors(s.instrument(mux))
}

func (s *Service) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if err := s.db.DB.Ping(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "postgres: "+err.Error())
		return
	}
	if err := s.obj.Ping(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "object storage: "+err.Error())
		return
	}
	w.WriteHeader(http.StatusOK)
}

// cors answers the browser. The edge (Envoy) answers the preflight before
// authz in both environments; these headers cover the actual response and
// a collector reached directly. The key is public by design (it only
// writes), so any origin may send: the plan's origins are not a secret.
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
		h.Set("Access-Control-Allow-Headers", "authorization, content-type, content-encoding")
		h.Set("Access-Control-Max-Age", "600")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (r *statusRecorder) WriteHeader(code int) { r.code = code; r.ResponseWriter.WriteHeader(code) }

func (s *Service) instrument(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		next.ServeHTTP(rec, r)
		route := r.Pattern
		if route == "" {
			route = "unmatched"
		}
		s.m.Inc("oop_rum_requests_total", "route", route, "code", metrics.Code(rec.code))
		s.m.Observe("oop_rum_request_duration_seconds", time.Since(start).Seconds(), "route", route)
	})
}

// withCaller reads the tenant the edge authenticated. A request without it
// did not come through Envoy and authz.
func (s *Service) withCaller(h func(http.ResponseWriter, *http.Request, Caller)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tenant := r.Header.Get(HeaderTenant)
		if !ids.ValidTenantID(tenant) {
			writeError(w, http.StatusUnauthorized, "missing tenant: send the request through the ingest endpoint with your API key")
			return
		}
		env := r.Header.Get(HeaderEnv)
		if !signals.ValidEnvironment(env) {
			env = signals.DefaultEnvironment
		}
		h(w, r, Caller{TenantID: tenant, Environment: env, Country: rum.CountryFromHeaders(r.Header.Get), UserAgent: r.UserAgent()})
	}
}

// readBody decodes a JSON body, gunzipping when Content-Encoding says so.
// The size limit applies to the decompressed stream: a 1 MB body that
// inflates to 2 GB is the attack, not the 1 MB.
func (s *Service) readBody(r *http.Request, v any) error {
	var body io.Reader = r.Body
	if strings.EqualFold(r.Header.Get("Content-Encoding"), "gzip") {
		zr, err := gzip.NewReader(r.Body)
		if err != nil {
			return errors.New("body is not valid gzip")
		}
		defer zr.Close()
		body = zr
	}
	limited := io.LimitReader(body, s.cfg.MaxBodyBytes+1)
	buf, err := io.ReadAll(limited)
	if err != nil {
		return errors.New("could not read the body")
	}
	if int64(len(buf)) > s.cfg.MaxBodyBytes {
		return errTooLarge
	}
	if err := json.Unmarshal(buf, v); err != nil {
		return errors.New("invalid JSON body")
	}
	return nil
}

var errTooLarge = errors.New("body exceeds the size limit")

func (s *Service) events(w http.ResponseWriter, r *http.Request, c Caller) {
	var in EventsIn
	if err := s.readBody(r, &in); err != nil {
		if errors.Is(err, errTooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "batch exceeds "+strconv.FormatInt(s.cfg.MaxBodyBytes>>20, 10)+" MiB decompressed: flush more often")
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := detached(r)
	defer cancel()
	out, err := s.Ingest(ctx, c, &in)
	if err != nil {
		s.writeIngestError(w, c, err)
		return
	}
	writeJSON(w, http.StatusAccepted, out)
}

// detached is the context the writes run under once the body is in hand. A
// tab closing mid-request (keepalive flushes end that way all the time)
// cancels the request context, which would leave the chunk in the object
// store while the index update dies with "context canceled".
// The writes finish on their own clock, bounded by ingestTimeout.
func detached(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(r.Context()), ingestTimeout)
}

const ingestTimeout = 30 * time.Second

func (s *Service) writeIngestError(w http.ResponseWriter, c Caller, err error) {
	switch {
	case errors.Is(err, ErrInvalid), errors.Is(err, ErrNoFullSnapshot):
		s.mx.rejectedInvalid.Inc()
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, ErrSessionClosed):
		s.mx.rejectedClosed.Inc()
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, ErrSessionTooBig):
		s.mx.rejectedSessionCap.Inc()
		// 413, not 429: retrying this session cannot help, the SDK stops it.
		writeError(w, http.StatusRequestEntityTooLarge, err.Error())
	case errors.Is(err, ErrQuota):
		w.Header().Set("Retry-After", "300")
		writeError(w, http.StatusTooManyRequests, err.Error()+": upgrade the plan or wait for retention")
	default:
		s.mx.rejectedInternal.Inc()
		s.log.Error("ingest", "tenant", c.TenantID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func (s *Service) close(w http.ResponseWriter, r *http.Request, c Caller) {
	var in CloseIn
	if r.ContentLength != 0 {
		if err := s.readBody(r, &in); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	ctx, cancel := detached(r)
	defer cancel()
	if err := s.Close(ctx, c, r.PathValue("id"), &in); err != nil {
		s.writeIngestError(w, c, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": r.PathValue("id"), "status": "closed"})
}

func (s *Service) identify(w http.ResponseWriter, r *http.Request, c Caller) {
	var in IdentifyIn
	if err := s.readBody(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := detached(r)
	defer cancel()
	if err := s.Identify(ctx, c, &in); err != nil {
		s.writeIngestError(w, c, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": in.SessionID, "identified": true})
}

func writeJSON(w http.ResponseWriter, code int, v any) { httpkit.WriteJSON(w, code, v) }

func writeError(w http.ResponseWriter, code int, msg string) { httpkit.WriteError(w, code, msg) }
