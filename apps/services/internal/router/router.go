// Package router implements tenant-router (docs/decisions.md D10): it receives
// OTLP/HTTP from the consumer collectors and forwards it to the right tenant backend.
//
// Two modes:
//   - with an x-tenant-id header (traces, logs, metrics and events coming from
//     Kafka, where it travels as a message header): plain proxy, no parsing;
//   - without it (RED metrics from spanmetrics, which loses the request
//     context): the body is decoded and split by the tenant.id resource attribute.
package router

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

const (
	HeaderTenant = "x-tenant-id"
	AttrTenant   = "tenant.id"
	maxBody      = 32 << 20
)

type route struct {
	component backends.Component
	path      string
	query     string
	user      string // ClickHouse user (events only)
}

var routes = map[string]route{
	"/v1/traces":  {backends.Traces, "/insert/opentelemetry/v1/traces", "", ""},
	"/v1/logs":    {backends.Logs, "/insert/opentelemetry/v1/logs", "", ""},
	"/v1/metrics": {backends.Metrics, "/opentelemetry/v1/metrics", "", ""},
	// Events arrive as NDJSON from the consumer Vector.
	"/v1/events": {backends.Events, "/", "query=" + "INSERT+INTO+oop.events+FORMAT+JSONEachRow", "writer"},
}

type Router struct {
	AcceptTenant func(context.Context, string) (bool, error)
	// Class is the edition's account class (signals.AccountClass): its
	// accounts are never forwarded without AcceptTenant.
	Class  signals.AccountClass
	Client *http.Client
	M      *metrics.Registry
	Log    *slog.Logger
	// Target lets tests replace the backend address.
	Target func(c backends.Component, tenant string) string
	// Privacy returns the tenant's data-control masker (nil: none). An error
	// means the policy is unknown: the request is retried, never stored unmasked.
	Privacy func(ctx context.Context, tenant string) (*privacy.Masker, error)

	mx *routerMetrics // handles bound on M by New
}

func (rt *Router) masker(ctx context.Context, tenant string) (*privacy.Masker, error) {
	if rt.Privacy == nil {
		return nil, nil
	}
	m, err := rt.Privacy(ctx, tenant)
	if err != nil {
		rt.mx.privacyErrors.Inc()
		return nil, fmt.Errorf("data-control policy of tenant %s unavailable: %w", tenant, err)
	}
	if m == nil || !m.Active() {
		return nil, nil
	}
	return m, nil
}

// applyPrivacy decodes an OTLP body, masks it and re-encodes it as protobuf.
func (rt *Router) applyPrivacy(m *privacy.Masker, path, contentType string, body []byte) ([]byte, string, error) {
	isJSON := strings.HasPrefix(contentType, "application/json")
	var n int
	var out []byte
	var err error
	switch path {
	case "/v1/traces":
		var td ptrace.Traces
		if isJSON {
			td, err = (&ptrace.JSONUnmarshaler{}).UnmarshalTraces(body)
		} else {
			td, err = (&ptrace.ProtoUnmarshaler{}).UnmarshalTraces(body)
		}
		if err == nil {
			n = m.Traces(td)
			out, err = (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
		}
	case "/v1/logs":
		var ld plog.Logs
		if isJSON {
			ld, err = (&plog.JSONUnmarshaler{}).UnmarshalLogs(body)
		} else {
			ld, err = (&plog.ProtoUnmarshaler{}).UnmarshalLogs(body)
		}
		if err == nil {
			n = m.Logs(ld)
			out, err = (&plog.ProtoMarshaler{}).MarshalLogs(ld)
		}
	case "/v1/metrics":
		var md pmetric.Metrics
		if isJSON {
			md, err = (&pmetric.JSONUnmarshaler{}).UnmarshalMetrics(body)
		} else {
			md, err = (&pmetric.ProtoUnmarshaler{}).UnmarshalMetrics(body)
		}
		if err == nil {
			n = m.Metrics(md)
			out, err = (&pmetric.ProtoMarshaler{}).MarshalMetrics(md)
		}
	case "/v1/events":
		var buf bytes.Buffer
		for _, line := range bytes.Split(body, []byte("\n")) {
			if len(bytes.TrimSpace(line)) == 0 {
				continue
			}
			masked, c := m.EventLine(line)
			n += c
			buf.Write(masked)
			buf.WriteByte('\n')
		}
		return buf.Bytes(), contentType, nil
	default:
		return body, contentType, nil
	}
	if err != nil {
		rt.mx.rejectedDecode.Inc()
		return nil, "", fmt.Errorf("invalid OTLP payload: %w", err)
	}
	rt.mx.masked(strings.TrimPrefix(path, "/v1/")).Add(int64(n))
	return out, "application/x-protobuf", nil
}

// transport keeps enough idle connections per backend for the fan-out to
// many tenant stacks (the default keeps 2 per host).
func transport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConns = 1000
	t.MaxIdleConnsPerHost = 100
	return t
}

func New(m *metrics.Registry) *Router {
	return &Router{
		Client: &http.Client{Timeout: 30 * time.Second, Transport: run.Transport(transport())},
		M:      m,
		mx:     newRouterMetrics(m),
		Log:    slog.Default(),
		Target: func(c backends.Component, tenant string) string { return c.URL(tenant) },
		Class:  signals.Class(),
	}
}

func (rt *Router) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rr, ok := routes[r.URL.Path]
	if r.Method != http.MethodPost || !ok {
		http.Error(w, "unknown route", http.StatusNotFound)
		return
	}
	if !rr.component.Deployed() {
		// Only a shared dev stack (make dev, TENANT_BACKENDS) leaves
		// components out; the cluster deploys every one. The caller here
		// is a consumer reading Kafka, not the client (who already got its
		// answer from the gateway): acknowledge so it does not retry data
		// nobody stores, and count it (oop_router_dropped_total{reason}).
		_, _ = io.Copy(io.Discard, http.MaxBytesReader(nil, r.Body, maxBody))
		rt.mx.droppedNotDeployed.Inc()
		w.WriteHeader(http.StatusOK)
		return
	}
	body, err := readBody(r)
	if err != nil {
		rt.mx.rejectedBody.Inc()
		code := http.StatusBadRequest
		if errors.Is(err, errTooLarge) {
			code = http.StatusRequestEntityTooLarge
		}
		http.Error(w, err.Error(), code)
		return
	}
	tenant := r.Header.Get(HeaderTenant)
	if tenant != "" {
		if !ids.ValidTenantID(tenant) {
			rt.mx.rejectedTenant.Inc()
			http.Error(w, "invalid x-tenant-id", http.StatusBadRequest)
			return
		}
		contentType := r.Header.Get("Content-Type")
		m, err := rt.masker(r.Context(), tenant)
		if err != nil {
			rt.reply(w, http.StatusServiceUnavailable, err)
			return
		}
		if m != nil {
			if body, contentType, err = rt.applyPrivacy(m, r.URL.Path, contentType, body); err != nil {
				rt.reply(w, http.StatusBadRequest, err)
				return
			}
		}
		code, err := rt.forward(r.Context(), rr, tenant, contentType, body)
		rt.reply(w, code, err)
		return
	}
	var code int
	switch r.URL.Path {
	case "/v1/metrics":
		code, err = rt.splitMetrics(r.Context(), rr, r.Header.Get("Content-Type"), body)
	case "/v1/events":
		code, err = rt.splitEvents(r.Context(), rr, body)
	default:
		rt.mx.rejectedNoTenant.Inc()
		http.Error(w, "missing x-tenant-id", http.StatusBadRequest)
		return
	}
	rt.reply(w, code, err)
}

func (rt *Router) reply(w http.ResponseWriter, code int, err error) {
	if err != nil {
		http.Error(w, err.Error(), code)
		return
	}
	w.WriteHeader(code)
}

var errTooLarge = errors.New("payload too large")

func readBody(r *http.Request) ([]byte, error) {
	var rd io.Reader = http.MaxBytesReader(nil, r.Body, maxBody)
	if strings.EqualFold(r.Header.Get("Content-Encoding"), "gzip") {
		gz, err := gzip.NewReader(rd)
		if err != nil {
			return nil, fmt.Errorf("invalid gzip: %w", err)
		}
		defer gz.Close()
		rd = io.LimitReader(gz, maxBody+1)
	}
	b, err := io.ReadAll(rd)
	var mbe *http.MaxBytesError
	if errors.As(err, &mbe) || len(b) > maxBody {
		return nil, errTooLarge
	}
	return b, err
}

// forward returns the status for the collector: 5xx and 429 make it retry
// (only that request, which belongs to a single tenant).
func (rt *Router) forward(ctx context.Context, rr route, tenant, contentType string, body []byte) (int, error) {
	if rt.AcceptTenant != nil || rt.Class.Has(tenant) {
		if rt.AcceptTenant == nil {
			return http.StatusServiceUnavailable, fmt.Errorf("account deadline unavailable")
		}
		ok, err := rt.AcceptTenant(ctx, tenant)
		if err != nil {
			return http.StatusServiceUnavailable, err
		}
		if !ok {
			// Safety net: authz refuses inactive and expired accounts with
			// a 403 before Kafka (#95.6); what lands here was accepted
			// before the change (messages still in Kafka) or raced it.
			rt.mx.droppedTenantInactive.Inc()
			return http.StatusOK, nil
		}
	}
	url := rt.Target(rr.component, tenant) + rr.path
	if rr.query != "" {
		url += "?" + rr.query
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return http.StatusInternalServerError, err
	}
	if contentType == "" {
		contentType = "application/x-protobuf"
	}
	req.Header.Set("Content-Type", contentType)
	if rr.user != "" {
		req.Header.Set("X-ClickHouse-User", rr.user)
	}
	start := time.Now()
	resp, err := rt.Client.Do(req)
	bm := rt.mx.backend(rr.component.Name)
	bm.duration.Observe(time.Since(start).Seconds())
	if err != nil {
		var dnsErr *net.DNSError
		if errors.As(err, &dnsErr) && dnsErr.IsNotFound {
			// The tenant has no such backend (deleted, or events not enabled): retrying cannot help.
			bm.noBackend.Inc()
			return http.StatusBadRequest, fmt.Errorf("tenant %s has no %s backend", tenant, rr.component.Name)
		}
		bm.unreachable.Inc()
		return http.StatusServiceUnavailable, fmt.Errorf("backend %s of tenant %s unreachable: %w", rr.component.Name, tenant, err)
	}
	defer resp.Body.Close()
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	bm.result(resp.StatusCode).Inc()
	bm.bytes.Add(int64(len(body)))
	if resp.StatusCode >= 300 {
		code := resp.StatusCode
		if code >= 400 && code < 500 && code != http.StatusTooManyRequests {
			// Permanent error (bad data): retrying will not help.
			return http.StatusBadRequest, fmt.Errorf("backend %s rejected: %s", rr.component.Name, bytes.TrimSpace(msg))
		}
		return http.StatusServiceUnavailable, fmt.Errorf("backend %s answered %d", rr.component.Name, code)
	}
	return http.StatusOK, nil
}

// splitMetrics splits an ExportMetricsServiceRequest by tenant.id.
func (rt *Router) splitMetrics(ctx context.Context, rr route, contentType string, body []byte) (int, error) {
	var md pmetric.Metrics
	var err error
	isJSON := strings.HasPrefix(contentType, "application/json")
	if isJSON {
		md, err = (&pmetric.JSONUnmarshaler{}).UnmarshalMetrics(body)
	} else {
		md, err = (&pmetric.ProtoUnmarshaler{}).UnmarshalMetrics(body)
	}
	if err != nil {
		rt.mx.rejectedDecode.Inc()
		return http.StatusBadRequest, fmt.Errorf("invalid OTLP metrics: %w", err)
	}
	// Exponential histograms onto one fixed, coarse-enough grid (see exphist.go).
	if n := CapExpScale(md, MaxExpScale); n > 0 {
		rt.mx.exphistDownscaled.Add(int64(n))
	}
	parts := Split(md)
	worst := http.StatusOK
	var firstErr error
	for tenant, part := range parts {
		if !ids.ValidTenantID(tenant) {
			rt.mx.rejectedNoTenantAttr.Inc()
			continue
		}
		m, err := rt.masker(ctx, tenant)
		if err != nil {
			worst, firstErr = rt.merge(worst, firstErr, http.StatusServiceUnavailable, err, rr)
			continue
		}
		if m != nil {
			rt.mx.masked("metrics").Add(int64(m.Metrics(part)))
		}
		out, err := (&pmetric.ProtoMarshaler{}).MarshalMetrics(part)
		if err != nil {
			return http.StatusInternalServerError, err
		}
		code, err := rt.forward(ctx, rr, tenant, "application/x-protobuf", out)
		worst, firstErr = rt.merge(worst, firstErr, code, err, rr)
	}
	return worst, firstErr
}

// splitEvents groups NDJSON events by their tenant_id field, drops the
// field and inserts each group into that tenant's ClickHouse.
func (rt *Router) splitEvents(ctx context.Context, rr route, body []byte) (int, error) {
	groups := map[string]*bytes.Buffer{}
	for _, line := range bytes.Split(body, []byte("\n")) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 {
			continue
		}
		var ev map[string]json.RawMessage
		if err := json.Unmarshal(line, &ev); err != nil {
			rt.mx.rejectedDecode.Inc()
			continue
		}
		var tenant string
		_ = json.Unmarshal(ev["tenant_id"], &tenant)
		if !ids.ValidTenantID(tenant) {
			rt.mx.rejectedNoTenantAttr.Inc()
			continue
		}
		delete(ev, "tenant_id")
		out, err := json.Marshal(ev)
		if err != nil {
			rt.mx.rejectedDecode.Inc()
			continue
		}
		if groups[tenant] == nil {
			groups[tenant] = &bytes.Buffer{}
		}
		groups[tenant].Write(out)
		groups[tenant].WriteByte('\n')
	}
	worst := http.StatusOK
	var firstErr error
	for tenant, buf := range groups {
		body := buf.Bytes()
		m, err := rt.masker(ctx, tenant)
		if err != nil {
			worst, firstErr = rt.merge(worst, firstErr, http.StatusServiceUnavailable, err, rr)
			continue
		}
		if m != nil {
			if body, _, err = rt.applyPrivacy(m, "/v1/events", "application/x-ndjson", body); err != nil {
				worst, firstErr = rt.merge(worst, firstErr, http.StatusBadRequest, err, rr)
				continue
			}
		}
		code, err := rt.forward(ctx, rr, tenant, "application/x-ndjson", body)
		worst, firstErr = rt.merge(worst, firstErr, code, err, rr)
	}
	return worst, firstErr
}

// merge folds one tenant's result into a batch result. A permanent error
// (4xx) drops only that tenant's part and is counted; a transient error (5xx)
// fails the batch so the collector retries it (others get duplicates, which
// cumulative counters and event inserts tolerate).
func (rt *Router) merge(worst int, firstErr error, code int, err error, rr route) (int, error) {
	if code >= 400 && code < 500 {
		rt.mx.backend(rr.component.Name).dropped.Inc()
		rt.Log.Warn("dropped tenant batch", "backend", rr.component.Name, "err", err)
		return worst, firstErr
	}
	if err != nil && firstErr == nil {
		firstErr = err
	}
	if code > worst {
		worst = code
	}
	return worst, firstErr
}

// Split groups ResourceMetrics by tenant.id and removes the attribute.
// Resources without tenant.id end up under the "" key. The resources are
// moved out of md, which is left with empty ones.
func Split(md pmetric.Metrics) map[string]pmetric.Metrics {
	out := map[string]pmetric.Metrics{}
	rms := md.ResourceMetrics()
	for i := 0; i < rms.Len(); i++ {
		rm := rms.At(i)
		tenant := ""
		if v, ok := rm.Resource().Attributes().Get(AttrTenant); ok {
			tenant = v.AsString()
		}
		dst, ok := out[tenant]
		if !ok {
			dst = pmetric.NewMetrics()
			out[tenant] = dst
		}
		n := dst.ResourceMetrics().AppendEmpty()
		rm.MoveTo(n)
		n.Resource().Attributes().Remove(AttrTenant)
	}
	return out
}
