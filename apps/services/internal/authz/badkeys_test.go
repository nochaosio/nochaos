package authz

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"
)

func (f *fixture) callFrom(xff, auth string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/check/v1/traces", nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	if xff != "" {
		req.Header.Set("X-Forwarded-For", xff)
	}
	rec := httptest.NewRecorder()
	f.srv.ServeHTTP(rec, req)
	return rec
}

func TestBadKeysLimitPerAddress(t *testing.T) {
	f := setup(t)
	f.srv.bad = newBadKeys(5, 0)
	attacker, other := "203.0.113.9", "198.51.100.7"

	// The valid key is used once, so the cache knows it.
	if c := f.callFrom(attacker, "Bearer "+f.token).Code; c != http.StatusOK {
		t.Fatalf("valid key: %d", c)
	}
	for i := range 5 {
		if c := f.callFrom(attacker, "Bearer oop_guess"+string(rune('a'+i))).Code; c != http.StatusUnauthorized {
			t.Fatalf("guess %d: %d, want 401 within the allowance", i, c)
		}
	}
	rec := f.callFrom(attacker, "Bearer oop_guessz")
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("over the allowance: %d (Retry-After %q), want 429 with Retry-After", rec.Code, rec.Header().Get("Retry-After"))
	}
	if c := f.callFrom(attacker, "").Code; c != http.StatusTooManyRequests {
		t.Fatalf("no token over the allowance: %d, want 429", c)
	}
	// Redis is not asked for unknown tokens any more.
	f.mr.Close()
	if c := f.callFrom(attacker, "Bearer oop_another").Code; c != http.StatusTooManyRequests {
		t.Fatalf("blocked address with Redis down: %d, want 429 (no lookup)", c)
	}
	f.mr.Restart()

	// The valid key from the same address keeps working.
	if c := f.callFrom(attacker, "Bearer "+f.token).Code; c != http.StatusOK {
		t.Fatalf("valid key from the blocked address: %d, want 200", c)
	}
	// Another address is not affected.
	if c := f.callFrom(other, "Bearer oop_guess").Code; c != http.StatusUnauthorized {
		t.Fatalf("other address: %d, want 401", c)
	}
	// The allowance comes back with time.
	f.clock = f.clock.Add(time.Minute)
	if c := f.callFrom(attacker, "Bearer oop_guess").Code; c != http.StatusUnauthorized {
		t.Fatalf("after a minute: %d, want 401", c)
	}
}

func TestBadKeysOffWithoutLimitOrAddress(t *testing.T) {
	f := setup(t) // BadKeysPerMinute 0
	for range 50 {
		if c := f.callFrom("203.0.113.9", "Bearer oop_guess").Code; c != http.StatusUnauthorized {
			t.Fatalf("limit off: %d, want 401", c)
		}
	}
	f.srv.bad = newBadKeys(1, 0)
	for range 5 {
		if c := f.callFrom("", "Bearer oop_guess").Code; c != http.StatusUnauthorized {
			t.Fatalf("no client address: %d, want 401", c)
		}
	}
}

func TestClientAddr(t *testing.T) {
	cases := map[string]string{
		"":                                "invalid IP",
		"203.0.113.9":                     "203.0.113.9",
		"1.2.3.4, 203.0.113.9":            "203.0.113.9", // the client may prepend anything; Envoy appends last
		"::ffff:203.0.113.9":              "203.0.113.9",
		"2001:db8:1:2:aaaa::1":            "2001:db8:1:2::",
		"2001:db8:1:2:aaaa::1, garbage":   "invalid IP",
		"forged, 2001:db8:1:2:bbbb::ffff": "2001:db8:1:2::",
	}
	for xff, want := range cases {
		r := httptest.NewRequest(http.MethodPost, "/", nil)
		if xff != "" {
			r.Header.Set("X-Forwarded-For", xff)
		}
		if got := clientAddr(r, 1).String(); got != want {
			t.Errorf("%q: %s, want %s", xff, got, want)
		}
	}
	// A proxy in front of Envoy: the client is one entry further left.
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r.Header.Add("X-Forwarded-For", "forged, 203.0.113.9")
	r.Header.Add("X-Forwarded-For", "10.0.0.2")
	if got := clientAddr(r, 2).String(); got != "203.0.113.9" {
		t.Errorf("hops 2: %s, want 203.0.113.9", got)
	}
	if got := clientAddr(r, 4).IsValid(); got {
		t.Error("hops past the entries must give no address")
	}
}

func TestBadKeysBoundedMemory(t *testing.T) {
	b := newBadKeys(1, 3)
	now := time.Unix(0, 0)
	for i := range 10 {
		b.fail(netip.AddrFrom4([4]byte{10, 0, 0, byte(i)}), now)
	}
	if n := len(b.buckets); n > 3 {
		t.Fatalf("%d addresses tracked, want at most 3", n)
	}
}
