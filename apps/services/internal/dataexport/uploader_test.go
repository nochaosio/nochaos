package dataexport

import (
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// fakeS3 answers path-style PUT and DELETE like S3, and refuses a wrong
// access key the way S3 does.
type fakeS3 struct {
	mu      sync.Mutex
	objects map[string][]byte
	headers map[string]http.Header
	deleted []string
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !strings.Contains(r.Header.Get("Authorization"), "Credential=GOODKEY/") {
		w.Header().Set("Content-Type", "application/xml")
		w.WriteHeader(http.StatusForbidden)
		io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidAccessKeyId</Code><Message>The AWS Access Key Id you provided does not exist in our records.</Message></Error>`)
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	switch r.Method {
	case http.MethodPut:
		b, _ := io.ReadAll(r.Body)
		f.objects[r.URL.Path] = b
		f.headers[r.URL.Path] = r.Header.Clone()
		w.Header().Set("ETag", `"abc"`)
		w.WriteHeader(http.StatusOK)
	case http.MethodDelete:
		f.deleted = append(f.deleted, r.URL.Path)
		delete(f.objects, r.URL.Path)
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func fakeDest(srv *httptest.Server, key string) Destination {
	return Destination{TenantID: "acme0001", Enabled: true, Endpoint: strings.TrimPrefix(srv.URL, "https://"), UseTLS: true, Region: "us-east-1",
		Bucket: "acme-telemetry", Prefix: "nochaos", PathStyle: true, AccessKeyID: key, SecretKey: "secret"}
}

func TestS3PutAndTest(t *testing.T) {
	f := &fakeS3{objects: map[string][]byte{}, headers: map[string]http.Header{}}
	srv := httptest.NewTLSServer(f)
	defer srv.Close()
	up := NewS3(true, nil)
	up.testTransport = srv.Client().Transport

	var gz strings.Builder
	zw := gzip.NewWriter(&gz)
	zw.Write([]byte(`{"a":1}` + "\n"))
	zw.Close()
	key := "nochaos/logs/env=production/year=2026/month=12/day=02/hour=21/x.jsonl.gz"
	if err := up.Put(context.Background(), fakeDest(srv, "GOODKEY"), key, []byte(gz.String())); err != nil {
		t.Fatal(err)
	}
	got, ok := f.objects["/acme-telemetry/"+key]
	if !ok || string(got) != gz.String() {
		t.Fatalf("object not stored where expected: %v", f.objects)
	}
	h := f.headers["/acme-telemetry/"+key]
	if h.Get("Content-Encoding") != "gzip" || h.Get("Content-Type") != "application/x-ndjson" {
		t.Fatalf("headers: %v", h)
	}

	if err := up.Test(context.Background(), fakeDest(srv, "GOODKEY")); err != nil {
		t.Fatal(err)
	}
	if len(f.deleted) != 1 || f.deleted[0] != "/acme-telemetry/nochaos/_nochaos/connection-test" {
		t.Fatalf("test object not cleaned up: %v", f.deleted)
	}

	err := up.Test(context.Background(), fakeDest(srv, "BADKEY"))
	if err == nil || !strings.HasPrefix(err.Error(), "InvalidAccessKeyId") {
		t.Fatalf("want the S3 error code, got %v", err)
	}
	if strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "Signature") {
		t.Fatalf("error leaks request details: %v", err)
	}
}

func TestS3GuardRefusesPlatformAndPrivateAddresses(t *testing.T) {
	ctx := context.Background()
	d := Destination{TenantID: "acme0001", Endpoint: "127.0.0.1:1", Region: "us-east-1", Bucket: "b-1", AccessKeyID: "k", SecretKey: "s", PathStyle: true}
	// Loopback and cloud metadata: never, even on a self-hosted install.
	for _, ep := range []string{"127.0.0.1:9000", "169.254.169.254", "[::1]:9000"} {
		d.Endpoint = ep
		err := NewS3(true, nil).Test(ctx, d)
		if err == nil || !strings.Contains(err.Error(), "private or reserved") {
			t.Errorf("%s: want refused, got %v", ep, err)
		}
	}
	// Private ranges: refused in the cloud (allowPrivate=false).
	d.Endpoint = "10.1.2.3:9000"
	if err := NewS3(false, nil).Test(ctx, d); err == nil || !strings.Contains(err.Error(), "private or reserved") {
		t.Errorf("cloud must refuse private endpoints, got %v", err)
	}
}
