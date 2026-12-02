package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// editionServer is a server of the edition as pkg/bootstrap starts it: the
// managed service with public sign-up (another edition sets it).
func editionServer(ed edition.Edition) *Server {
	return New(Config{Edition: ed, PublicSignup: ed.IsCloud()}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func serve(s *Server, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "https://app.example"+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://app.example")
	req.Header.Set("X-Forwarded-Proto", "https")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	return rec
}

func TestEditionDefaults(t *testing.T) {
	c := editionServer("")
	if c.cfg.Edition != edition.Community || c.publicSignup() {
		t.Fatalf("the zero Config is the community edition, without sign-up: %q", c.cfg.Edition)
	}
	if _, ok := c.cfg.Limits.(edition.NoLimits); !ok {
		t.Fatalf("community limits: %T", c.cfg.Limits)
	}
	// pkg/bootstrap passes the community's fixed stores; without a
	// Provisioner the stores are made outside the platform.
	if _, ok := c.cfg.Provisioner.(tenantStacks); !ok {
		t.Fatalf("default provisioner: %T", c.cfg.Provisioner)
	}
	f := New(Config{Provisioner: edition.FixedStores{}}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if _, ok := f.cfg.Provisioner.(edition.FixedStores); !ok {
		t.Fatalf("the provisioner passed: %T", f.cfg.Provisioner)
	}
	// The cloud's commercial extension points come from another edition;
	// without them a server falls back to the community's (pkg/bootstrap
	// refuses to start such a cloud binary). Its stores are per tenant.
	k := editionServer(edition.Cloud)
	if _, ok := k.cfg.Limits.(edition.NoLimits); !ok {
		t.Fatalf("cloud limits without nochaos-cloud: %T", k.cfg.Limits)
	}
	if _, ok := k.cfg.Provisioner.(tenantStacks); !ok {
		t.Fatalf("cloud provisioner: %T", k.cfg.Provisioner)
	}
}

// The portal reads the edition before anyone signs in.
func TestSetupStatusNamesTheEdition(t *testing.T) {
	for _, ed := range []edition.Edition{edition.Community, edition.Cloud} {
		rec := serve(editionServer(ed), "GET", "/api/setup", "")
		var out struct {
			Edition string
			Signup  bool
		}
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Edition != string(ed) || out.Signup != ed.IsCloud() {
			t.Fatalf("%s: GET /api/setup = %d %s", ed, rec.Code, rec.Body)
		}
	}
}

func TestCommunitySignupRefused(t *testing.T) {
	rec := serve(editionServer(edition.Community), "POST", "/api/auth/signup", `{"email":"a@example.com","username":"alice","password":"a-long-password"}`)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "invitation") {
		t.Fatalf("community sign-up: %d %s", rec.Code, rec.Body)
	}
}

// Public sign-up is a capability (Config.PublicSignup), not the edition: a
// cloud server without it keeps the first run and refuses sign-ups.
func TestPublicSignupIsACapability(t *testing.T) {
	s := New(Config{Edition: edition.Cloud}, nil, nil, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if rec := serve(s, "POST", "/api/auth/signup", `{"email":"a@example.com","username":"alice","password":"a-long-password"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("sign-up without PublicSignup: %d %s", rec.Code, rec.Body)
	}
	routes := map[string]bool{}
	s.routeSeen = func(pattern string, _, _ any) { routes[pattern] = true }
	_ = s.Handler()
	if !routes["POST /api/setup"] {
		t.Fatal("the first run is routed without public sign-up")
	}
	open := editionServer(edition.Cloud)
	routes = map[string]bool{}
	open.routeSeen = func(pattern string, _, _ any) { routes[pattern] = true }
	_ = open.Handler()
	if routes["POST /api/setup"] {
		t.Fatal("the first run with public sign-up")
	}
	// With public sign-up an extension serves POST /api/auth/signup.
	if routes["POST /api/auth/signup"] {
		t.Fatal("the platform routes the sign-up an extension serves")
	}
}
