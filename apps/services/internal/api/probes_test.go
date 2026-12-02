package api

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// A client that leaves "enabled" out must get a running probe on create, and
// must not pause one on edit (found by qa/synthetics/matrix.mjs: probes
// created through the API without the field never ran).
func TestDecodeProbeEnabled(t *testing.T) {
	for _, c := range []struct {
		body string
		set  bool
		want bool
	}{
		{`{"name":"a","target":"example.com","module":"icmp"}`, false, false},
		{`{"name":"a","target":"example.com","module":"icmp","enabled":true}`, true, true},
		{`{"name":"a","target":"example.com","module":"icmp","enabled":false}`, true, false},
	} {
		r := httptest.NewRequest("POST", "/api/probes", strings.NewReader(c.body))
		r.Header.Set("Content-Type", "application/json")
		p, enabled, err := decodeProbe(r, Session{TenantID: "t1"})
		if err != nil {
			t.Fatal(err)
		}
		if (enabled != nil) != c.set || p.Enabled != c.want || p.TenantID != "t1" || p.Name != "a" {
			t.Errorf("%s: enabled set=%v value=%v, probe %+v", c.body, enabled != nil, p.Enabled, p)
		}
	}
}

func TestProbeRange(t *testing.T) {
	r := httptest.NewRequest("GET", "/api/probes/x?range=7d", nil)
	from, to, err := probeRange(r)
	if err != nil || to.Sub(from).Round(time.Hour) != 7*24*time.Hour {
		t.Fatalf("7d: %v %v %v", from, to, err)
	}
	for _, q := range []string{"range=2y", "start=10&end=5", "start=abc&end=1"} {
		if _, _, err := probeRange(httptest.NewRequest("GET", "/api/probes/x?"+q, nil)); err == nil {
			t.Errorf("%s must be refused", q)
		}
	}
	now := time.Now().Unix()
	r = httptest.NewRequest("GET", "/api/probes/x?start=1&end="+strconv.FormatInt(now, 10), nil)
	from, _, err = probeRange(r)
	if err != nil || time.Since(from) > 32*24*time.Hour {
		t.Fatalf("start is capped at the retention: %v %v", from, err)
	}
}
