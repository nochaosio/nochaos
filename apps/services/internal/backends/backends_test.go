package backends

import (
	"strings"
	"testing"
)

func TestMetricsHealthUsesReadPath(t *testing.T) {
	// /health would pass on vmauth while vmstorage is still starting.
	if !strings.HasPrefix(Metrics.HealthPath, "/api/v1/") {
		t.Fatalf("metrics must be probed through the query API, got %s", Metrics.HealthPath)
	}
	if got := Metrics.URL("abcdefgh"); got != "http://metrics.t-abcdefgh.svc.cluster.local:8428" {
		t.Fatal(got)
	}
}

func TestConfigureSharedStack(t *testing.T) {
	t.Cleanup(func() { _ = Configure("") })
	if err := Configure(" metrics=http://metrics:8428 , traces=http://traces:10428/ "); err != nil {
		t.Fatal(err)
	}
	if got := Metrics.URL("abcdefgh"); got != "http://metrics:8428" {
		t.Fatalf("metrics = %q", got)
	}
	if got := Traces.URL("zzzzzzzz"); got != "http://traces:10428" {
		t.Fatalf("every tenant shares the stack: %q", got)
	}
	if !Metrics.Deployed() || Logs.Deployed() || Events.Deployed() {
		t.Fatal("only listed components are deployed")
	}
	if Logs.URL("abcdefgh") != "" {
		t.Fatal("a component that is not deployed has no address")
	}
	if err := Configure(""); err != nil || !Logs.Deployed() || Logs.URL("abcdefgh") != "http://logs.t-abcdefgh.svc.cluster.local:9428" {
		t.Fatal("empty spec must restore the per-tenant namespaces")
	}
}

func TestConfigureRejectsBadSpecs(t *testing.T) {
	t.Cleanup(func() { _ = Configure("") })
	for _, spec := range []string{
		"bogus=http://x:1",
		"metrics",
		"metrics=ftp://x:1",
		"metrics=http://",
		"metrics=http://x:1/select",
		"metrics=http://x:1?a=b",
		"metrics=http://x:1,metrics=http://y:1",
		"metrics=:/bad",
	} {
		if err := Configure(spec); err == nil {
			t.Errorf("%q accepted", spec)
		}
	}
	if !Logs.Deployed() {
		t.Fatal("a rejected spec must not change the configuration")
	}
}
