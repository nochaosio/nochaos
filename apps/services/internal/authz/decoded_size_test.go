package authz

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"

	"bytes"
	"compress/gzip"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestDecodedSize(t *testing.T) {
	var compressed bytes.Buffer
	gz := gzip.NewWriter(&compressed)
	_, _ = gz.Write([]byte(strings.Repeat("x", 10000)))
	_ = gz.Close()
	r := httptest.NewRequest("POST", "/v1/events", &compressed)
	r.Header.Set("Content-Encoding", "gzip")
	n, err := decodedSize(r, signals.Events)
	if err != nil || n != 10000 {
		t.Fatalf("decoded size %d: %v", n, err)
	}
	r = httptest.NewRequest("POST", "/v1/logs", strings.NewReader("invalid"))
	r.Header.Set("Content-Encoding", "gzip")
	if _, err := decodedSize(r, signals.Events); err == nil {
		t.Fatal("accepted invalid gzip")
	}
}

// Issue #99: OTLP/JSON was refused because a route did not forward
// Content-Type to authz, so the JSON body was read as protobuf.
func TestDecodedSizeOTLPJSON(t *testing.T) {
	body := `{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"a"}}]},"scopeLogs":[{"logRecords":[{"body":{"stringValue":"hello"}}]}]}]}`
	r := httptest.NewRequest("POST", "/v1/logs", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if n, err := decodedSize(r, signals.Logs); err != nil || n != int64(len(body)) {
		t.Fatalf("OTLP/JSON with its content type: %d, %v", n, err)
	}
	r = httptest.NewRequest("POST", "/v1/logs", strings.NewReader(body))
	if _, err := decodedSize(r, signals.Logs); err == nil {
		t.Fatal("without Content-Type the JSON body must not parse as protobuf (the header has to reach authz)")
	}
}

// The ext_authz filter in front of the OTLP routes must forward the headers
// authz needs to parse the body (Content-Type, Content-Encoding,
// Grpc-Encoding); a policy once lacked Content-Type (#99). make dev's edge
// is checked here; a deployment's edge carries the same list.
func TestIngestPoliciesForwardBodyHeaders(t *testing.T) {
	raw, err := os.ReadFile("../../../../dev/config/envoy.yaml")
	if err != nil {
		t.Fatal(err)
	}
	found := 0
	for _, line := range strings.Split(string(raw), "\n") {
		if !strings.Contains(line, "allowed_headers:") {
			continue
		}
		found++
		for _, h := range []string{"authorization", "content-type", "content-encoding", "grpc-encoding"} {
			if !strings.Contains(line, "{exact: "+h+"}") {
				t.Errorf("envoy.yaml ext_authz forwards no %s: %s", h, strings.TrimSpace(line))
			}
		}
	}
	if found == 0 {
		t.Fatal("no ext_authz allowed_headers in dev/config/envoy.yaml")
	}
}
