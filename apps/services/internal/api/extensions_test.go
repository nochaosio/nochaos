package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

// fakeExtension registers one public route and one job, and keeps the Host.
type fakeExtension struct {
	host  extension.Host
	ran   chan struct{}
	calls int
}

func (f *fakeExtension) Name() string { return "fake" }

func (f *fakeExtension) Register(h extension.Host, r extension.Registrar) {
	f.calls++
	f.host = h
	r.Public("POST /api/fake", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Name string }
		if err := extension.ReadJSON(r, &in); err != nil {
			extension.WriteError(w, http.StatusBadRequest, err.Error())
			return
		}
		if !h.Allow(r.Context(), "fake", h.ClientIP(r), 1, time.Minute) {
			extension.WriteError(w, http.StatusTooManyRequests, "slow down")
			return
		}
		h.Inc("oop_api_fake_total")
		extension.WriteJSON(w, http.StatusAccepted, map[string]any{"hello": in.Name, "ip": h.ClientIP(r)})
	})
	r.Job(extension.Job{Name: "tick", Every: time.Hour, Run: func(context.Context) error {
		select {
		case f.ran <- struct{}{}:
		default:
		}
		return nil
	}})
}

// The extension contract (pkg/extension): routes behind the platform's
// middleware, jobs started with the platform's, the Host's services, and
// Register called once.
func TestExtensionContract(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	ext := &fakeExtension{ran: make(chan struct{}, 1)}
	for _, ed := range []edition.Edition{edition.Community, edition.Cloud} {
		ext.calls = 0
		s := New(Config{Edition: ed, PublicURL: "https://app.example", Extensions: []extension.API{ext}}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
		mr.FlushAll()

		rec := serve(s, "POST", "/api/fake", `{"name":"ana"}`)
		if rec.Code != http.StatusAccepted || rec.Header().Get("Content-Type") != "application/json" {
			t.Fatalf("%s: extension route: %d %s", ed, rec.Code, rec.Body)
		}
		// The platform's middleware runs first: secure headers and CSRF.
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: extension route without the platform's secure headers", ed)
		}
		form := httptest.NewRequest("POST", "https://app.example/api/fake", strings.NewReader("name=ana"))
		form.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		form.Header.Set("Origin", "https://app.example")
		form.Header.Set("X-Forwarded-Proto", "https")
		frec := httptest.NewRecorder()
		s.Handler().ServeHTTP(frec, form)
		if rec := frec; rec.Code != http.StatusUnsupportedMediaType {
			t.Errorf("%s: a form post reached the extension: %d", ed, rec.Code)
		}
		if rec := serve(s, "POST", "/api/fake", `{"nope":1}`); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: unknown field accepted: %d", ed, rec.Code)
		}
		// Allow: one per window per address, then 429.
		if rec := serve(s, "POST", "/api/fake", `{"name":"ana"}`); rec.Code != http.StatusTooManyRequests {
			t.Errorf("%s: rate limit through Host.Allow: %d", ed, rec.Code)
		}
		if ext.host.PublicURL() != "https://app.example" || ext.host.Logger() == nil || ext.host.DB() != nil {
			t.Errorf("%s: host services", ed)
		}
		rec = httptest.NewRecorder()
		ext.host.InternalError(rec, errors.New("boom"))
		if rec.Code != http.StatusInternalServerError {
			t.Errorf("%s: InternalError: %d", ed, rec.Code)
		}

		ctx, cancel := context.WithCancel(context.Background())
		s.runExtensionJobs(ctx)
		select {
		case <-ext.ran:
		case <-time.After(5 * time.Second):
			t.Errorf("%s: the extension job did not run", ed)
		}
		cancel()
		if ext.calls != 1 {
			t.Errorf("%s: Register called %d times, want once", ed, ext.calls)
		}
	}
	if extension.StorageKey("ab12") != "oop:storage:ab12" {
		t.Error("StorageKey changed: usage-reporter and the API would disagree")
	}
}
