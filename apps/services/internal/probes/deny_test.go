package probes

import (
	"context"
	"errors"
	"net/netip"
	"testing"
	"time"
)

func TestGuardAlwaysBlocksLoopbackAndMetadata(t *testing.T) {
	g := Guard{AllowPrivate: true}
	for _, ip := range []string{"127.0.0.1", "169.254.169.254", "::1", "fe80::1", "0.0.0.0", "::ffff:127.0.0.1"} {
		if g.Allowed(netip.MustParseAddr(ip)) {
			t.Errorf("%s allowed with private targets on", ip)
		}
	}
	if !g.Allowed(netip.MustParseAddr("192.168.1.10")) {
		t.Error("a LAN address must stay reachable with private targets on")
	}
}

func TestGuardDenyListWinsOverAllowPrivate(t *testing.T) {
	addrs := map[string][]netip.Addr{
		"redis":  {netip.MustParseAddr("172.20.0.5")},
		"events": {netip.MustParseAddr("172.20.0.6")},
	}
	calls := 0
	d, err := ParseDenyList("redis, events ,missing", "10.96.0.0/12,192.168.50.7")
	if err != nil {
		t.Fatal(err)
	}
	d.Lookup = func(_ context.Context, h string) ([]netip.Addr, error) {
		calls++
		if a, ok := addrs[h]; ok {
			return a, nil
		}
		return nil, errors.New("no such host")
	}
	g := Guard{AllowPrivate: true, Deny: d}
	for _, ip := range []string{"172.20.0.5", "172.20.0.6", "10.100.1.1", "192.168.50.7"} {
		if g.Allowed(netip.MustParseAddr(ip)) {
			t.Errorf("%s must be denied", ip)
		}
	}
	if !g.Allowed(netip.MustParseAddr("172.20.0.99")) || !g.Allowed(netip.MustParseAddr("192.168.50.8")) {
		t.Error("addresses outside the deny list must stay reachable")
	}
	if calls != 3 {
		t.Errorf("names resolved %d times, want once each (3) within Refresh", calls)
	}

	// The container restarts with a new address and the old one is kept
	// while the name does not resolve.
	addrs["redis"] = nil
	delete(addrs, "redis")
	d.Refresh = 0
	time.Sleep(time.Millisecond)
	if g.Allowed(netip.MustParseAddr("172.20.0.5")) {
		t.Error("an address must stay denied while its name does not resolve")
	}
	addrs["redis"] = []netip.Addr{netip.MustParseAddr("172.20.0.9")}
	if g.Allowed(netip.MustParseAddr("172.20.0.9")) {
		t.Error("the new address must be denied after a refresh")
	}
}

func TestParseDenyListRejectsBadCIDR(t *testing.T) {
	if _, err := ParseDenyList("", "10.0.0.0/33"); err == nil {
		t.Error("an invalid CIDR must be an error")
	}
	if _, err := ParseDenyList("", "not-an-ip"); err == nil {
		t.Error("an invalid address must be an error")
	}
}

func TestNilDenyListDeniesNothing(t *testing.T) {
	var d *DenyList
	if d.Contains(netip.MustParseAddr("8.8.8.8")) {
		t.Error("nil deny list must deny nothing")
	}
}
