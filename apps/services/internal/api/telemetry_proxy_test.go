package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// Grafana sees the BFF's Host (its own service name), so it must not get the
// browser's Origin: its CSRF check would refuse every query made through a
// host name other than its root URL ("origin not allowed"). The BFF already
// refused cross-site requests itself; the user and role headers are ours.
func TestGrafanaProxyDropsOriginAndSetsUser(t *testing.T) {
	var got *http.Request
	grafana := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(r.Context())
		w.Write([]byte(`{"results":{}}`))
	}))
	defer grafana.Close()
	s, _ := flowServer(t, "", true)
	s.backendURL = func(string, string) string { return grafana.URL }
	req := httptest.NewRequest(http.MethodPost, "/grafana/api/ds/query", nil)
	req.Header.Set("Origin", "http://app.localhost:18080")
	req.Header.Set("X-Webauth-User", "mallory")
	rec := httptest.NewRecorder()
	s.proxyGrafana(rec, req, Session{TenantID: "t1", Username: "alice", Role: "owner"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body.String())
	}
	if got.Header.Get("Origin") != "" {
		t.Fatalf("Origin forwarded to Grafana: %q", got.Header.Get("Origin"))
	}
	if got.Header.Get("X-Webauth-User") != "alice" || got.URL.Path != "/grafana/api/ds/query" {
		t.Fatalf("forwarded as user %q path %s", got.Header.Get("X-Webauth-User"), got.URL.Path)
	}
}
