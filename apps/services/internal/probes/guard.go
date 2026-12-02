package probes

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"syscall"
	"time"
)

// The prober runs inside the platform and dials addresses an account typed
// in, so it must not become a way into the platform's own network (SSRF):
// every connection, including to a proxy or a DNS server, is checked after
// name resolution, at connect time, against the ranges below. make dev and
// self-hosted installations may allow private ranges (Guard.AllowPrivate),
// never the platform's own services nor loopback and link-local.

var blocked = func() []netip.Prefix {
	var out []netip.Prefix
	for _, s := range []string{
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
		"172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.168.0.0/16", "198.18.0.0/15",
		"198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
		"::/128", "::1/128", "::ffff:0:0/96", "64:ff9b::/96", "100::/64", "2001:db8::/32",
		"fc00::/7", "fe80::/10", "ff00::/8",
	} {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

// ErrBlocked is returned for an address in a private or reserved range.
var ErrBlocked = errors.New("address is private or reserved; the prober only reaches public addresses")

// alwaysBlocked holds the ranges no probe reaches, even with private targets
// allowed: the prober's own loopback and link-local (cloud metadata at
// 169.254.169.254).
var alwaysBlocked = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("127.0.0.0/8"), netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("::/128"), netip.MustParsePrefix("::1/128"), netip.MustParsePrefix("fe80::/10"),
}

// Guard decides which addresses the prober may reach.
//
// AllowPrivate lets a self-hosted installation probe its own network. Even
// then, Deny keeps the platform's own services (its databases, caches and
// stores) and the always-blocked ranges out of reach, so a member cannot
// use a probe to talk to them.
type Guard struct {
	AllowPrivate bool
	Deny         *DenyList

	// unguarded turns every check off. Only this package's tests set it,
	// to probe servers they start on the loopback.
	unguarded bool
}

// Allowed reports whether ip may be probed.
func (g Guard) Allowed(ip netip.Addr) bool {
	if g.unguarded {
		return true
	}
	ip = ip.Unmap()
	for _, p := range alwaysBlocked {
		if p.Contains(ip) {
			return false
		}
	}
	if g.Deny.Contains(ip) {
		return false
	}
	if g.AllowPrivate {
		return true
	}
	for _, p := range blocked {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

// control runs after resolution, before connect: the address checked is
// the one connected to, so DNS rebinding cannot slip past.
func (g Guard) control(_, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil {
		return fmt.Errorf("unexpected address %q", address)
	}
	if !g.Allowed(ap.Addr()) {
		return fmt.Errorf("%s: %w", ap.Addr(), ErrBlocked)
	}
	return nil
}

// Dialer returns a net.Dialer that applies the guard.
func (g Guard) Dialer(timeout time.Duration) *net.Dialer {
	return &net.Dialer{Timeout: timeout, Control: g.control, KeepAlive: -1}
}

// Resolve looks host up and returns the address to use for the family
// (ip4, ip6 or "" for IPv4 first). IP literals are returned as they are.
// The guard is applied to the result.
func (g Guard) Resolve(ctx context.Context, host, family string) (netip.Addr, error) {
	if ip, err := netip.ParseAddr(host); err == nil {
		if !g.Allowed(ip) {
			return netip.Addr{}, fmt.Errorf("%s: %w", ip, ErrBlocked)
		}
		return ip.Unmap(), nil
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return netip.Addr{}, err
	}
	var v4, v6 []netip.Addr
	for _, a := range addrs {
		a = a.Unmap()
		if a.Is4() {
			v4 = append(v4, a)
		} else {
			v6 = append(v6, a)
		}
	}
	var pick []netip.Addr
	switch family {
	case "ip4":
		pick = v4
	case "ip6":
		pick = v6
	default:
		pick = append(v4, v6...)
	}
	if len(pick) == 0 {
		return netip.Addr{}, fmt.Errorf("%s has no %s address", host, map[string]string{"ip4": "IPv4", "ip6": "IPv6", "": "IP"}[family])
	}
	if !g.Allowed(pick[0]) {
		return netip.Addr{}, fmt.Errorf("%s resolves to %s: %w", host, pick[0], ErrBlocked)
	}
	return pick[0], nil
}
