package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

// An Authenticated route answers 401 without a session, and the role the
// extension declared decides, wildcards included; other routes keep the
// platform's rules. An unknown role is a programming error.
func TestExtensionAuthenticatedRole(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := New(Config{Edition: edition.Cloud, Extensions: []extension.API{authedOnly{}}}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if rec := serve(s, "POST", "/api/x/items/7/note", `{}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no session: %d", rec.Code)
	}
	for _, c := range []struct{ method, path, want string }{
		{"POST", "/api/x/items/7/note", extension.RoleViewer},
		{"DELETE", "/api/x/items/7", extension.RoleOwner},
		{"POST", "/api/alerts", extension.RoleMember}, // the platform's rule
		{"POST", "/api/tokens", extension.RoleAdmin},
	} {
		if got := s.requiredRole(httptest.NewRequest(c.method, c.path, nil)); got != c.want {
			t.Errorf("%s %s: role %q, want %q", c.method, c.path, got, c.want)
		}
	}
	defer func() {
		if recover() == nil {
			t.Error("an unknown role was accepted")
		}
	}()
	extRegistrar{s: s, name: "bad"}.Authenticated("GET /api/x/bad", "superuser", nil)
}

type authedOnly struct{}

func (authedOnly) Name() string { return "x" }
func (authedOnly) Register(_ extension.Host, r extension.Registrar) {
	ok := func(w http.ResponseWriter, _ *http.Request, _ extension.Session) { w.WriteHeader(http.StatusNoContent) }
	r.Authenticated("POST /api/x/items/{id}/note", extension.RoleViewer, ok)
	r.Authenticated("DELETE /api/x/items/{id}", extension.RoleOwner, ok)
}
