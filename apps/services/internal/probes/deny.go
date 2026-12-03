package probes

import (
	"context"
	"net"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// DefaultDenyHosts names the services of the Docker Compose installation
// (the edge and the portal are left out: they are the public entry point);
// the Helm chart passes its own names (PROBE_DENY_HOSTS, DATA_EXPORT_DENY_HOSTS).
const DefaultDenyHosts = "postgres,redis,api,authz,tenant-router,alerter,mcp,rum-collector,pipeline,events-gw,flagd,objstore,mailpit,metrics,logs,traces,events,grafana,jaeger,kafka,flink,jobmanager,data-export"

// DenyList is a set of addresses no probe may reach: fixed ranges, plus the
// current addresses of named hosts (the platform's own services). Names are
// resolved again every Refresh, because container addresses change when a
// container restarts. A nil DenyList denies nothing.
type DenyList struct {
	Prefixes []netip.Prefix
	Hosts    []string
	Refresh  time.Duration
	Lookup   func(ctx context.Context, host string) ([]netip.Addr, error)

	mu       sync.Mutex
	resolved map[netip.Addr]struct{}
	at       time.Time
}

// ParseDenyList reads comma-separated host names and CIDRs or IPs (as in
// PROBE_DENY_HOSTS and PROBE_DENY_CIDRS). Invalid CIDRs are returned as errors.
func ParseDenyList(hosts, cidrs string) (*DenyList, error) {
	d := &DenyList{Refresh: 30 * time.Second}
	for _, h := range strings.Split(hosts, ",") {
		if h = strings.TrimSpace(h); h != "" {
			d.Hosts = append(d.Hosts, h)
		}
	}
	for _, c := range strings.Split(cidrs, ",") {
		c = strings.TrimSpace(c)
		if c == "" {
			continue
		}
		if !strings.Contains(c, "/") {
			ip, err := netip.ParseAddr(c)
			if err != nil {
				return nil, err
			}
			d.Prefixes = append(d.Prefixes, netip.PrefixFrom(ip.Unmap(), ip.Unmap().BitLen()))
			continue
		}
		p, err := netip.ParsePrefix(c)
		if err != nil {
			return nil, err
		}
		d.Prefixes = append(d.Prefixes, p.Masked())
	}
	return d, nil
}

// Contains reports whether ip is denied.
func (d *DenyList) Contains(ip netip.Addr) bool {
	if d == nil {
		return false
	}
	ip = ip.Unmap()
	for _, p := range d.Prefixes {
		if p.Contains(ip) {
			return true
		}
	}
	if len(d.Hosts) == 0 {
		return false
	}
	_, ok := d.addrs()[ip]
	return ok
}

func (d *DenyList) addrs() map[netip.Addr]struct{} {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.resolved != nil && time.Since(d.at) < d.Refresh {
		return d.resolved
	}
	lookup := d.Lookup
	if lookup == nil {
		lookup = func(ctx context.Context, host string) ([]netip.Addr, error) {
			return net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out := make(map[netip.Addr]struct{})
	// A name that does not resolve now keeps the addresses it had: a
	// restarting service must not open a window.
	for a := range d.resolved {
		out[a] = struct{}{}
	}
	for _, h := range d.Hosts {
		addrs, err := lookup(ctx, h)
		if err != nil {
			continue
		}
		for _, a := range addrs {
			out[a.Unmap()] = struct{}{}
		}
	}
	d.resolved, d.at = out, time.Now()
	return out
}
