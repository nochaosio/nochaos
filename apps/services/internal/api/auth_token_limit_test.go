package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// Redeeming an emailed token hashes a password first: past the per-address
// budget both endpoints answer 429 before any hashing or database work (the
// Server has no store here, so reaching it would panic).
func TestTokenRedeemLimitedPerIP(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	s := New(Config{}, nil, rdb, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	h := s.Handler()
	if err := mr.Set(keys.RateLimit("token-ip", "198.51.100.7"), strconv.Itoa(maxTokenAttemptsIP)); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ path, body string }{
		{"/api/auth/reset", `{"token":"x","password":"correct horse battery staple"}`},
		{"/api/invitations/accept", `{"token":"` + strings.Repeat("a", 64) + `","username":"alice","password":"correct horse battery staple"}`},
	} {
		r := httptest.NewRequest("POST", c.path, strings.NewReader(c.body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Forwarded-For", "198.51.100.7")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		if rec.Code != http.StatusTooManyRequests {
			t.Fatalf("%s: code %d, want 429 (%s)", c.path, rec.Code, rec.Body.String())
		}
	}
}
