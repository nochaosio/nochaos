// Command loadgen sends realistic OTLP/HTTP traces, logs and metrics plus JSON
// events to the ingestion endpoint for one or more tenants, and reports the
// ingestion latency and status codes. Used for demos and load tests. The
// generator is internal/loadgen, which the API's fake data also runs.
//
//	loadgen -endpoint http://localhost:14318 -tokens oop_a,oop_b -rps 20 -duration 2m
//
// With -duration 0 it runs forever (continuous demo traffic); -incidents
// adds a 4-minute degradation of payment/checkout every 20 minutes.
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/loadgen"
)

func main() {
	endpointURL := flag.String("endpoint", "http://localhost:14318", "ingestion base URL (make dev's edge)")
	tokensFlag := flag.String("tokens", os.Getenv("OOP_TOKENS"), "comma-separated ingestion tokens (one per tenant)")
	rps := flag.Float64("rps", 5, "trace requests per second per tenant")
	tracesPerReq := flag.Int("traces", 20, "traces per request")
	duration := flag.Duration("duration", time.Minute, "how long to run")
	caFile := flag.String("ca", "", "CA certificate to trust")
	env := flag.String("env", "prod", "deployment.environment.name")
	events := flag.Bool("events", true, "also send JSON events")
	host := flag.String("host", "", "Host header and TLS server name, when -endpoint is an internal address")
	incidents := flag.Bool("incidents", false, "simulate a payment incident for 4 minutes every 20 minutes")
	infra := flag.Bool("infra", false, "also simulate hosts and a Kubernetes cluster (first token only)")
	rumPerMin := flag.Int("rum", 0, "browser sessions per minute per tenant for real user monitoring (0 = none)")
	llmPerMin := flag.Int("llm", 0, "AI traces (agent runs, LLM and embedding calls) per minute per tenant (0 = none)")
	flag.Parse()
	if *tokensFlag == "" {
		fmt.Fprintln(os.Stderr, "-tokens is required")
		os.Exit(2)
	}
	tokens := strings.Split(*tokensFlag, ",")

	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12, ServerName: *host}
	if *caFile != "" {
		pem, err := os.ReadFile(*caFile)
		if err != nil {
			panic(err)
		}
		pool := x509.NewCertPool()
		pool.AppendCertsFromPEM(pem)
		tlsCfg.RootCAs = pool
	}
	client := &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{TLSClientConfig: tlsCfg, MaxIdleConnsPerHost: 64, ForceAttemptHTTP2: true}}

	ctx := context.Background()
	forever := *duration == 0
	if !forever {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, *duration)
		defer cancel()
	}
	opts := loadgen.Options{
		Endpoint: *endpointURL, Host: *host, Tokens: tokens, RPS: *rps, TracesPerReq: *tracesPerReq, Env: *env,
		Events: *events, Infra: *infra, RUMPerMin: *rumPerMin, LLMPerMin: *llmPerMin, Incidents: *incidents, Client: client,
		Stats: loadgen.NewStats(),
	}
	st := opts.Stats
	done := make(chan struct{})
	start := time.Now()
	go func() {
		loadgen.Run(ctx, opts)
		close(done)
	}()
	every := 10 * time.Second
	if forever {
		every = time.Minute
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for running := true; running; {
		select {
		case <-done:
			running = false
		case <-t.C:
			sent, spans, size, failed := st.Progress()
			fmt.Printf("… %d requests, %d spans, %.1f MB, %d failures, incident=%t\n", sent, spans, float64(size)/1e6, failed, loadgen.Incident())
			if forever {
				st.TrimLatencies()
			}
		}
	}
	out, _ := json.MarshalIndent(st.Report(len(tokens), time.Since(start).Seconds()), "", "  ")
	fmt.Println(string(out))
}
