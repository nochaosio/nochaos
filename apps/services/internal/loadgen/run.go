package loadgen

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

// Options of one run. Every signal goes to Endpoint with each token in turn
// (one per tenant).
type Options struct {
	Endpoint string   // ingestion base URL, such as http://edge:4318
	Host     string   // Host header, when Endpoint is an internal address
	Tokens   []string // ingestion tokens, one per tenant
	// RPS trace requests per second per tenant, each with TracesPerReq
	// traces; logs ride every 2nd request, metrics every 10th, events every
	// 5th.
	RPS          float64
	TracesPerReq int
	Env          string // deployment.environment.name
	Events       bool
	Infra        bool // hosts and a Kubernetes cluster (first token only)
	RUMPerMin    int  // browser sessions per minute per tenant
	LLMPerMin    int  // AI traces per minute per tenant
	// Incidents: a 4-minute degradation of payment/checkout every 20 minutes.
	// Process-wide: set it from one run at a time.
	Incidents bool
	Client    *http.Client
	Stats     *Stats // counted into; nil = a new one
}

// NewStats is an empty count, for a caller that reads it while Run goes on.
func NewStats() *Stats { return &Stats{codes: map[string]int{}} }

// Run sends until ctx ends (a deadline or a cancel) and returns what was sent.
func Run(ctx context.Context, o Options) *Stats {
	if o.Incidents {
		incidents = true
	}
	if o.TracesPerReq <= 0 {
		o.TracesPerReq = 20
	}
	if o.RPS <= 0 {
		o.RPS = 1
	}
	if o.Env == "" {
		o.Env = "prod"
	}
	client := o.Client
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	st := o.Stats
	if st == nil {
		st = NewStats()
	}
	post := func(token, path, ctype string, body []byte, headers ...string) {
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, o.Endpoint+path, bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		if o.Host != "" {
			req.Host = o.Host
		}
		req.Header.Set("Content-Type", ctype)
		for i := 0; i+1 < len(headers); i += 2 {
			req.Header.Set(headers[i], headers[i+1])
		}
		start := time.Now()
		resp, err := client.Do(req)
		code := 0
		if err == nil {
			code = resp.StatusCode
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
		}
		st.record(strings.TrimPrefix(path, "/v1/"), code, time.Since(start), len(body))
	}
	// every waits for the next tick; false once the run is over.
	every := func(t *time.Ticker) bool {
		select {
		case <-t.C:
			return true
		case <-ctx.Done():
			return false
		}
	}
	var wg sync.WaitGroup
	if o.Infra && len(o.Tokens) > 0 {
		sim := newInfraSim()
		tok := strings.TrimSpace(o.Tokens[0])
		wg.Add(1)
		go func() {
			defer wg.Done()
			const interval = 15 * time.Second
			t := time.NewTicker(interval)
			defer t.Stop()
			for ctx.Err() == nil {
				mb, _ := (&pmetric.ProtoMarshaler{}).MarshalMetrics(sim.build(interval.Seconds()))
				post(tok, "/v1/metrics", "application/x-protobuf", mb)
				if !every(t) {
					return
				}
			}
		}()
	}
	for _, tok := range o.Tokens {
		tok := strings.TrimSpace(tok)
		if o.RUMPerMin > 0 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				t := time.NewTicker(time.Minute / time.Duration(o.RUMPerMin))
				defer t.Stop()
				for ctx.Err() == nil {
					sess := buildRUMSession(time.Now())
					country := rumCountry()
					for _, b := range sess.batches(o.Env) {
						post(tok, "/v1/rum/events", "application/json", b, "Content-Encoding", "gzip", "X-Country-Code", country)
					}
					closing, _ := json.Marshal(map[string]string{"exit_url": "https://shop.example.com/checkout/success"})
					post(tok, "/v1/rum/sessions/"+sess.id+"/close", "application/json", closing)
					if !every(t) {
						return
					}
				}
			}()
		}
		if o.LLMPerMin > 0 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				// One request every 5 s carries the traces of those 5 s.
				const interval = 5 * time.Second
				per := max(1, o.LLMPerMin*int(interval/time.Second)/60)
				t := time.NewTicker(interval)
				defer t.Stop()
				for ctx.Err() == nil {
					td := buildLLMTraces(per, o.Env, time.Now())
					b, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
					st.spans.Add(int64(td.SpanCount()))
					post(tok, "/v1/traces", "application/x-protobuf", b)
					if !every(t) {
						return
					}
				}
			}()
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			t := time.NewTicker(time.Duration(float64(time.Second) / o.RPS))
			defer t.Stop()
			n := 0
			sem := make(chan struct{}, 32)
			for every(t) {
				n++
				sem <- struct{}{}
				go func(n int) {
					defer func() { <-sem }()
					td := buildTraces(o.TracesPerReq, o.Env)
					b, _ := (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
					st.spans.Add(int64(td.SpanCount()))
					post(tok, "/v1/traces", "application/x-protobuf", b)
					if n%2 == 0 {
						lb, _ := (&plog.ProtoMarshaler{}).MarshalLogs(buildLogs(o.TracesPerReq*2, o.Env))
						post(tok, "/v1/logs", "application/x-protobuf", lb)
					}
					if n%10 == 0 {
						mb, _ := (&pmetric.ProtoMarshaler{}).MarshalMetrics(buildMetrics(o.Env))
						post(tok, "/v1/metrics", "application/x-protobuf", mb)
					}
					if o.Events && n%5 == 0 {
						post(tok, "/v1/events", "application/x-ndjson", append(buildEvents(10), journeyEvents(tok)...))
					}
				}(n)
			}
			for i := 0; i < cap(sem); i++ {
				sem <- struct{}{}
			}
		}()
	}
	wg.Wait()
	return st
}

// Report is what a run sent, for the loadgen command's summary.
func (s *Stats) Report(tenants int, elapsed float64) map[string]any {
	s.mu.Lock()
	lat := append([]float64(nil), s.lat...)
	codes := make(map[string]int, len(s.codes))
	for k, v := range s.codes {
		codes[k] = v
	}
	s.mu.Unlock()
	sort.Float64s(lat)
	q := func(p float64) float64 {
		if len(lat) == 0 {
			return 0
		}
		return lat[int(math.Min(float64(len(lat)-1), p*float64(len(lat))))]
	}
	return map[string]any{
		"tenants": tenants, "duration_s": math.Round(elapsed), "requests": s.sent.Load(),
		"requests_per_s": math.Round(float64(s.sent.Load())/elapsed*10) / 10,
		"spans":          s.spans.Load(), "spans_per_s": math.Round(float64(s.spans.Load()) / elapsed),
		"payload_mb":       math.Round(float64(s.bytes.Load())/1e5) / 10,
		"payload_mb_per_s": math.Round(float64(s.bytes.Load())/elapsed/1e4) / 100,
		"failures":         s.failures.Load(), "status": codes,
		"latency_ms": map[string]float64{"p50": q(0.5), "p95": q(0.95), "p99": q(0.99), "max": q(1)},
	}
}

// Progress is a one-line summary while a run goes on.
func (s *Stats) Progress() (requests, spans, bytes, failures int64) {
	return s.sent.Load(), s.spans.Load(), s.bytes.Load(), s.failures.Load()
}

// TrimLatencies drops the kept latencies (a run of days keeps memory flat).
func (s *Stats) TrimLatencies() {
	s.mu.Lock()
	s.lat = s.lat[:0]
	s.mu.Unlock()
}

// Incident reports whether the simulated payment incident is on now.
func Incident() bool { return incident() }
