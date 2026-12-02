package api

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

// A profile narrows the role per feature: none hides it, read refuses
// changes, a feature it does not name keeps what the role allows.
func TestProfileDenied(t *testing.T) {
	s := &Server{}
	s.profiles = newRoleCache(func(context.Context, string, string) (string, error) {
		return encodeProfile("Logs reader", map[string]string{"logs": "read", "apm": "none", "alerts": "write"}, true, nil)
	})
	sess := Session{TenantID: "t1", UserID: "u1"}
	cases := []struct {
		method, path, want string
	}{
		{http.MethodGet, "/api/logs/patterns", ""},
		{http.MethodPost, "/api/logs/patterns/abc/mute", "can read logs but not change it"},
		{http.MethodGet, "/api/red/services", "no access to apm"},
		{http.MethodGet, "/api/traces/abc", "no access to apm"},
		{http.MethodPost, "/api/alerts", ""},
		{http.MethodGet, "/api/events/search", ""}, // events not named: the role decides
		{http.MethodGet, "/api/members", ""},       // core: no module
	}
	for _, c := range cases {
		got := s.profileDenied(context.Background(), sess, c.method, c.path)
		if (c.want == "") != (got == "") || (c.want != "" && !strings.Contains(got, c.want)) {
			t.Errorf("%s %s: got %q, want %q", c.method, c.path, got, c.want)
		}
	}
	// keys and shared read-only users never carry a profile
	if got := s.profileDenied(context.Background(), Session{TenantID: "t1", UserID: "u1", MCP: true}, http.MethodGet, "/api/red/services"); got != "" {
		t.Errorf("mcp: %q", got)
	}
}
