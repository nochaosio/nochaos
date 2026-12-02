package notify

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

// WebhookBody is what a generic webhook receives. Version 1 is a contract:
// fields are only ever added. Title and text are the same words Slack and
// Discord show; event carries every field for automation.
type WebhookBody struct {
	Version int    `json:"version"`
	Source  string `json:"source"`
	Title   string `json:"title"`
	Text    string `json:"text"`
	Event   Event  `json:"event"`
}

// Hosts a webhook may never name: the cluster's own services and metadata.
var blockedSuffixes = []string{"localhost", ".local", ".internal", ".svc", ".cluster.local", ".localdomain", ".home.arpa"}

// validateWebhook accepts any public https URL. A query is allowed (a secret
// token in it is how receivers like PagerDuty or an n8n flow authenticate);
// credentials in the URL and fragments are not. Names are checked here and
// the resolved address again when connecting (publicDial), so a DNS answer
// that changes after validation cannot reach an internal address.
func validateWebhook(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.Hostname() == "" {
		return "", errors.New("the webhook URL must be an https URL, without credentials or fragment")
	}
	if len(raw) > 2000 {
		return "", errors.New("the webhook URL is at most 2000 characters")
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "localhost" || !strings.Contains(host, ".") {
		return "", errors.New("the webhook URL must name a public host")
	}
	for _, s := range blockedSuffixes {
		if strings.HasSuffix(host, s) {
			return "", errors.New("the webhook URL must name a public host")
		}
	}
	if ip, err := netip.ParseAddr(host); err == nil && !PublicAddr(ip) {
		return "", errors.New("the webhook URL must not point to a private, loopback or link-local address")
	}
	return u.String(), nil
}

var (
	cgnat     = netip.MustParsePrefix("100.64.0.0/10")
	benchmark = netip.MustParsePrefix("198.18.0.0/15") // RFC 2544, routed to internal networks by some providers
	nat64     = netip.MustParsePrefix("64:ff9b::/96")  // NAT64: maps any IPv4 address, private ones included
)

// PublicAddr reports whether an address is reachable on the internet: not
// private (RFC 1918, ULA), loopback, link-local (cloud metadata lives at
// 169.254.169.254), multicast, unspecified or carrier-grade NAT.
func PublicAddr(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsValid() && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !ip.IsLinkLocalMulticast() &&
		!ip.IsMulticast() && !ip.IsUnspecified() && !ip.IsInterfaceLocalMulticast() && !cgnat.Contains(ip) &&
		!benchmark.Contains(ip) && !nat64.Contains(ip)
}

// publicDial resolves the host and connects only to a public address.
func publicDial(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	d := &net.Dialer{Timeout: 3 * time.Second}
	for _, ip := range ips {
		if PublicAddr(ip) {
			return d.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		}
	}
	return nil, errors.New("the webhook host resolves only to non-public addresses")
}

// WebhookClient is Client for generic webhooks: same timeout, no redirects,
// no proxy from the environment, and only public addresses.
var WebhookClient = &http.Client{
	Timeout:       5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		DialContext:         publicDial,
		TLSHandshakeTimeout: 3 * time.Second,
		MaxIdleConns:        20,
		IdleConnTimeout:     60 * time.Second,
	},
}
