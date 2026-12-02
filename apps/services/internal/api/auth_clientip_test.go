package api

import (
	"net/http"
	"os"
	"strings"
	"testing"
)

// A client that sends its own X-Forwarded-For cannot choose the address the
// per-address limits and the audit log see: Envoy (use_remote_address) appends
// the real peer, and only the proxy-appended entries are read (QA 2026-11).
func TestClientIPForgedForwardedFor(t *testing.T) {
	cases := []struct {
		name string
		hops int
		xff  []string
		want string
	}{
		{"forged entries before Envoy's are ignored", 0, []string{"6.6.6.6, 7.7.7.7, 198.51.100.7"}, "198.51.100.7"},
		{"one hop is the default", 1, []string{"6.6.6.6, 198.51.100.7"}, "198.51.100.7"},
		{"two proxies: the entry before the inner proxy's", 2, []string{"6.6.6.6, 198.51.100.7, 10.244.4.77"}, "198.51.100.7"},
		{"several header lines are one list", 1, []string{"6.6.6.6", "198.51.100.7"}, "198.51.100.7"},
		{"fewer entries than hops: the leftmost", 3, []string{"198.51.100.7, 10.244.4.77"}, "198.51.100.7"},
		{"a non-address entry falls back to the socket peer", 1, []string{"6.6.6.6, not-an-ip"}, "10.0.0.1"},
		{"empty entries are skipped", 1, []string{"198.51.100.7, "}, "198.51.100.7"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := &Server{cfg: Config{XFFHops: c.hops}}
			r, _ := http.NewRequest("GET", "/", nil)
			r.RemoteAddr = "10.0.0.1:1234"
			for _, v := range c.xff {
				r.Header.Add("X-Forwarded-For", v)
			}
			if ip := s.clientIP(r); ip != c.want {
				t.Fatalf("got %s, want %s", ip, c.want)
			}
		})
	}
}

// The dev edge must append the real peer, or the API reads a client value.
func TestDevEnvoyAppendsRemoteAddress(t *testing.T) {
	b, err := os.ReadFile("../../../../dev/config/envoy.yaml")
	if err != nil {
		t.Skip("dev config not found:", err)
	}
	cfg := string(b)
	if n, want := strings.Count(cfg, "use_remote_address: true"), strings.Count(cfg, "v3.HttpConnectionManager"); n != want || want == 0 {
		t.Fatalf("every HTTP listener needs use_remote_address: true (%d of %d)", n, want)
	}
	if strings.Count(cfg, "xff_num_trusted_hops: 0") != strings.Count(cfg, "use_remote_address: true") {
		t.Fatal("the dev edge must trust no hop in front of it (xff_num_trusted_hops: 0)")
	}
}

func TestClientIP(t *testing.T) {
	cases := []struct {
		name, header, cf, xff, want string
	}{
		{"last hop without a trusted header", "", "", "1.2.3.4, 198.51.100.7", "198.51.100.7"},
		{"forged CF header ignored when not configured", "", "203.0.113.9", "1.2.3.4, 198.51.100.7", "198.51.100.7"},
		{"trusted header wins over the tunnel hop", "CF-Connecting-IP", "203.0.113.9", "203.0.113.9, 10.244.4.77", "203.0.113.9"},
		{"IPv6 client", "CF-Connecting-IP", "2804:14c::1", "10.244.4.77", "2804:14c::1"},
		{"garbage in the trusted header falls back", "CF-Connecting-IP", "not-an-ip", "1.2.3.4, 198.51.100.7", "198.51.100.7"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := &Server{cfg: Config{ClientIPHeader: c.header}}
			r, _ := http.NewRequest("GET", "/", nil)
			r.RemoteAddr = "10.0.0.1:1234"
			if c.cf != "" {
				r.Header.Set("CF-Connecting-IP", c.cf)
			}
			r.Header.Set("X-Forwarded-For", c.xff)
			if ip := s.clientIP(r); ip != c.want {
				t.Fatalf("got %s, want %s", ip, c.want)
			}
		})
	}
}

func TestClientIPTrustedProxies(t *testing.T) {
	trusted, err := ParseTrustedProxies("10.244.0.0/16, 173.245.48.0/20,2400:cb00::/32, 192.0.2.10")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name, remote, cf, xff, want string
	}{
		{"tunnel pod is trusted", "10.0.0.1:1234", "203.0.113.9", "10.244.4.77", "203.0.113.9"},
		{"Cloudflare edge is trusted", "10.0.0.1:1234", "203.0.113.9", "173.245.48.12", "203.0.113.9"},
		{"Cloudflare IPv6 edge is trusted", "10.0.0.1:1234", "203.0.113.9", "2400:cb00:1::5", "203.0.113.9"},
		{"single trusted address", "10.0.0.1:1234", "203.0.113.9", "192.0.2.10", "203.0.113.9"},
		{"direct client cannot forge the header", "10.0.0.1:1234", "203.0.113.9", "198.51.100.7", "198.51.100.7"},
		{"forged earlier hops do not help", "10.0.0.1:1234", "203.0.113.9", "10.244.4.77, 198.51.100.7", "198.51.100.7"},
		{"no X-Forwarded-For: the socket peer decides", "198.51.100.7:4444", "203.0.113.9", "", "198.51.100.7"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := &Server{cfg: Config{ClientIPHeader: "CF-Connecting-IP", TrustedProxies: trusted}}
			r, _ := http.NewRequest("GET", "/", nil)
			r.RemoteAddr = c.remote
			r.Header.Set("CF-Connecting-IP", c.cf)
			if c.xff != "" {
				r.Header.Set("X-Forwarded-For", c.xff)
			}
			if ip := s.clientIP(r); ip != c.want {
				t.Fatalf("got %s, want %s", ip, c.want)
			}
		})
	}
	if _, err := ParseTrustedProxies("10.0.0.0/33"); err == nil {
		t.Fatal("an invalid CIDR must be refused")
	}
	if _, err := ParseTrustedProxies("not-an-ip"); err == nil {
		t.Fatal("an invalid address must be refused")
	}
	if p, err := ParseTrustedProxies(" "); err != nil || len(p) != 0 {
		t.Fatalf("empty list: %v %v", p, err)
	}
}
