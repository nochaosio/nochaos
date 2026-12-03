// Package probes is synthetic monitoring: the platform checks a target from
// the outside on a schedule, the way Prometheus' blackbox_exporter does. A
// probe is a target, a module and an interval. A module says how to check:
// the prober (http, tcp, icmp, dns) and its options (method, headers, proxy,
// TLS, expected status and body, query and expected answer). The built-in
// modules cover the common cases; an account adds its own for the rest.
package probes

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Prober is how a module checks a target.
type Prober string

const (
	HTTP Prober = "http"
	TCP  Prober = "tcp"
	ICMP Prober = "icmp"
	DNS  Prober = "dns"
)

// Probers lists the probers in the order the portal shows them.
var Probers = []Prober{HTTP, TCP, ICMP, DNS}

// Config is the prober-specific part of a module. Only the section of the
// module's prober is kept; Validate drops the others.
type Config struct {
	// IPProtocol picks the address family when the target resolves to both:
	// "" (prefer IPv4, fall back to IPv6), "ip4" or "ip6".
	IPProtocol string      `json:"ip_protocol,omitempty"`
	HTTP       *HTTPConfig `json:"http,omitempty"`
	TCP        *TCPConfig  `json:"tcp,omitempty"`
	ICMP       *ICMPConfig `json:"icmp,omitempty"`
	DNS        *DNSConfig  `json:"dns,omitempty"`
}

// HTTPConfig is blackbox_exporter's http prober.
type HTTPConfig struct {
	Method  string            `json:"method,omitempty"` // GET when empty
	Headers map[string]string `json:"headers,omitempty"`
	Body    string            `json:"body,omitempty"`
	// ValidStatusCodes empty means any 2xx.
	ValidStatusCodes  []int `json:"valid_status_codes,omitempty"`
	NoFollowRedirects bool  `json:"no_follow_redirects,omitempty"`
	// TLS: skip the certificate check (self-signed), the SNI name, and
	// whether plain HTTP (or HTTPS) counts as a failure.
	InsecureSkipVerify bool   `json:"insecure_skip_verify,omitempty"`
	ServerName         string `json:"server_name,omitempty"`
	FailIfSSL          bool   `json:"fail_if_ssl,omitempty"`
	FailIfNotSSL       bool   `json:"fail_if_not_ssl,omitempty"`
	// ProxyURL is http://, https:// or socks5:// (credentials in the URL).
	ProxyURL    string     `json:"proxy_url,omitempty"`
	BasicAuth   *BasicAuth `json:"basic_auth,omitempty"`
	BearerToken string     `json:"bearer_token,omitempty"`
	// Regular expressions on the body (first MaxBody bytes).
	FailIfBodyMatches    []string `json:"fail_if_body_matches,omitempty"`
	FailIfBodyNotMatches []string `json:"fail_if_body_not_matches,omitempty"`
	// FailIfHeaderNotMatches: every header must match its expression.
	FailIfHeaderNotMatches []HeaderMatch `json:"fail_if_header_not_matches,omitempty"`
}

type BasicAuth struct {
	Username string `json:"username"`
	Password string `json:"password,omitempty"`
}

type HeaderMatch struct {
	Header string `json:"header"`
	Regexp string `json:"regexp"`
}

// TCPConfig is blackbox_exporter's tcp prober: connect, optionally TLS, then
// a scripted dialogue (send a line, expect a line matching an expression).
type TCPConfig struct {
	TLS                bool   `json:"tls,omitempty"`
	InsecureSkipVerify bool   `json:"insecure_skip_verify,omitempty"`
	ServerName         string `json:"server_name,omitempty"`
	// ProxyURL is socks5:// or http:// (CONNECT).
	ProxyURL      string `json:"proxy_url,omitempty"`
	QueryResponse []Step `json:"query_response,omitempty"`
}

// Step is one exchange of a TCP dialogue. Send is written as is (a newline is
// added when it has none); Expect reads lines until one matches.
type Step struct {
	Send   string `json:"send,omitempty"`
	Expect string `json:"expect,omitempty"`
}

// ICMPConfig sends Count echo requests. The check fails when more than
// MaxLossPercent of them go unanswered (nil: one reply is enough).
type ICMPConfig struct {
	Count          int  `json:"count,omitempty"`        // 3 when 0
	PayloadSize    int  `json:"payload_size,omitempty"` // 56 when 0
	MaxLossPercent *int `json:"max_loss_percent,omitempty"`
}

// DNSConfig resolves the probe target (a name) at Server.
type DNSConfig struct {
	Server    string `json:"server,omitempty"`     // DefaultDNSServer when empty
	QueryType string `json:"query_type,omitempty"` // A when empty
	Transport string `json:"transport,omitempty"`  // udp (default) or tcp
	// ValidRcodes empty means NOERROR.
	ValidRcodes []string `json:"valid_rcodes,omitempty"`
	// FailIfNoAnswer fails a NOERROR reply that holds no record of the type.
	FailIfNoAnswer bool `json:"fail_if_no_answer,omitempty"`
	// AnswerMatches: each expression must match at least one answer record
	// (formatted like dig: "example.com. 300 IN A 93.184.216.34").
	AnswerMatches []string `json:"answer_matches,omitempty"`
}

// DefaultDNSServer is used when a DNS module names no server. A public
// resolver, not the cluster's: the probe sees what the world sees.
const DefaultDNSServer = "1.1.1.1:53"

// Module is a named way to check a target.
type Module struct {
	ID          string `json:"id,omitempty"` // empty for built-in modules
	Name        string `json:"name"`
	Description string `json:"description"`
	Prober      Prober `json:"prober"`
	Config      Config `json:"config"`
	Builtin     bool   `json:"builtin"`
}

// Builtins are the modules every account has. Names are reserved.
var Builtins = []Module{
	{Name: "http_2xx", Prober: HTTP, Description: "GET the URL, follow redirects, expect a 2xx status.",
		Config: Config{HTTP: &HTTPConfig{Method: http.MethodGet}}},
	{Name: "http_post_2xx", Prober: HTTP, Description: "POST to the URL (empty body), expect a 2xx status.",
		Config: Config{HTTP: &HTTPConfig{Method: http.MethodPost}}},
	{Name: "http_head", Prober: HTTP, Description: "HEAD the URL without following redirects; any 2xx or 3xx counts as up.",
		Config: Config{HTTP: &HTTPConfig{Method: http.MethodHead, NoFollowRedirects: true, ValidStatusCodes: []int{200, 201, 202, 204, 301, 302, 303, 307, 308}}}},
	{Name: "tcp_connect", Prober: TCP, Description: "Open a TCP connection to host:port.",
		Config: Config{TCP: &TCPConfig{}}},
	{Name: "tls_connect", Prober: TCP, Description: "TCP connection and TLS handshake to host:port; reports when the certificate expires.",
		Config: Config{TCP: &TCPConfig{TLS: true}}},
	{Name: "icmp", Prober: ICMP, Description: "Ping the host (3 echo requests); up when one is answered.",
		Config: Config{ICMP: &ICMPConfig{Count: 3}}},
	{Name: "dns_a", Prober: DNS, Description: "Resolve the name (type A) at 1.1.1.1; expect NOERROR with at least one record.",
		Config: Config{DNS: &DNSConfig{QueryType: "A", FailIfNoAnswer: true}}},
}

func init() {
	for i := range Builtins {
		Builtins[i].Builtin = true
	}
}

// Builtin returns the built-in module with that name.
func Builtin(name string) (Module, bool) {
	for _, m := range Builtins {
		if m.Name == name {
			return m, true
		}
	}
	return Module{}, false
}

// ValidationError is a user-facing input error (HTTP 400).
type ValidationError struct{ Msg string }

func (e ValidationError) Error() string { return e.Msg }

func invalid(format string, a ...any) error { return ValidationError{Msg: fmt.Sprintf(format, a...)} }

var (
	moduleName = regexp.MustCompile(`^[a-z][a-z0-9_-]{1,62}$`)
	headerName = regexp.MustCompile(`^[A-Za-z0-9!#$%&'*+.^_|~-]{1,128}$`)
	dnsTypes   = map[string]bool{"A": true, "AAAA": true, "CNAME": true, "MX": true, "TXT": true, "NS": true, "SOA": true, "SRV": true, "PTR": true, "CAA": true}
	rcodes     = map[string]bool{"NOERROR": true, "FORMERR": true, "SERVFAIL": true, "NXDOMAIN": true, "NOTIMP": true, "REFUSED": true}
	methods    = map[string]bool{"GET": true, "HEAD": true, "POST": true, "PUT": true, "PATCH": true, "DELETE": true, "OPTIONS": true}
)

const (
	maxHeaders   = 32
	maxBodyLen   = 64 << 10
	maxRegexps   = 16
	maxRegexpLen = 512
	maxSteps     = 16
	maxValueLen  = 4096
)

// Validate checks a custom module and normalizes it (drops the sections of
// other probers, fills defaults).
func (m *Module) Validate() error {
	m.Name = strings.TrimSpace(m.Name)
	m.Description = strings.TrimSpace(m.Description)
	if !moduleName.MatchString(m.Name) {
		return invalid("module name must be 2 to 63 lowercase letters, digits, - or _, starting with a letter")
	}
	if _, taken := Builtin(m.Name); taken {
		return invalid("%q is a built-in module; pick another name", m.Name)
	}
	if len(m.Description) > 300 {
		return invalid("description must have at most 300 characters")
	}
	switch m.Config.IPProtocol {
	case "", "ip4", "ip6":
	default:
		return invalid("ip_protocol must be ip4, ip6 or empty")
	}
	c := &m.Config
	var err error
	switch m.Prober {
	case HTTP:
		if c.HTTP == nil {
			c.HTTP = &HTTPConfig{}
		}
		c.TCP, c.ICMP, c.DNS = nil, nil, nil
		err = c.HTTP.validate()
	case TCP:
		if c.TCP == nil {
			c.TCP = &TCPConfig{}
		}
		c.HTTP, c.ICMP, c.DNS = nil, nil, nil
		err = c.TCP.validate()
	case ICMP:
		if c.ICMP == nil {
			c.ICMP = &ICMPConfig{}
		}
		c.HTTP, c.TCP, c.DNS = nil, nil, nil
		err = c.ICMP.validate()
	case DNS:
		if c.DNS == nil {
			c.DNS = &DNSConfig{}
		}
		c.HTTP, c.TCP, c.ICMP = nil, nil, nil
		err = c.DNS.validate()
	default:
		return invalid("prober must be http, tcp, icmp or dns")
	}
	return err
}

func checkRegexps(field string, list []string) error {
	if len(list) > maxRegexps {
		return invalid("%s: at most %d expressions", field, maxRegexps)
	}
	for _, re := range list {
		if re == "" || len(re) > maxRegexpLen {
			return invalid("%s: expressions must have 1 to %d characters", field, maxRegexpLen)
		}
		if _, err := regexp.Compile(re); err != nil {
			return invalid("%s: %q is not a valid expression: %v", field, re, err)
		}
	}
	return nil
}

func checkProxy(raw string, schemes ...string) error {
	if raw == "" {
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return invalid("proxy_url must be a URL like http://proxy:3128")
	}
	for _, s := range schemes {
		if u.Scheme == s {
			return nil
		}
	}
	return invalid("proxy_url scheme must be one of %s", strings.Join(schemes, ", "))
}

func (h *HTTPConfig) validate() error {
	h.Method = strings.ToUpper(strings.TrimSpace(h.Method))
	if h.Method == "" {
		h.Method = http.MethodGet
	}
	if !methods[h.Method] {
		return invalid("method must be GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS")
	}
	if len(h.Headers) > maxHeaders {
		return invalid("at most %d headers", maxHeaders)
	}
	for k, v := range h.Headers {
		if !headerName.MatchString(k) {
			return invalid("header name %q is not valid", k)
		}
		if len(v) > maxValueLen || strings.ContainsAny(v, "\r\n") {
			return invalid("header %s: value too long or has a line break", k)
		}
		if strings.EqualFold(k, "Content-Length") {
			return invalid("Content-Length is set by the prober")
		}
	}
	if len(h.Body) > maxBodyLen {
		return invalid("body must have at most %d bytes", maxBodyLen)
	}
	for _, code := range h.ValidStatusCodes {
		if code < 100 || code > 599 {
			return invalid("status codes must be between 100 and 599")
		}
	}
	if len(h.ValidStatusCodes) > 64 {
		return invalid("at most 64 status codes")
	}
	sort.Ints(h.ValidStatusCodes)
	if h.FailIfSSL && h.FailIfNotSSL {
		return invalid("fail_if_ssl and fail_if_not_ssl cannot both be set")
	}
	if len(h.ServerName) > 253 {
		return invalid("server_name is too long")
	}
	if err := checkProxy(h.ProxyURL, "http", "https", "socks5"); err != nil {
		return err
	}
	if h.BasicAuth != nil && h.BasicAuth.Username == "" && h.BasicAuth.Password == "" {
		h.BasicAuth = nil
	}
	if h.BasicAuth != nil && (len(h.BasicAuth.Username) > 256 || len(h.BasicAuth.Password) > 1024 || strings.Contains(h.BasicAuth.Username, ":")) {
		return invalid("basic auth: username up to 256 characters without ':', password up to 1024")
	}
	if len(h.BearerToken) > maxValueLen || strings.ContainsAny(h.BearerToken, "\r\n") {
		return invalid("bearer token is too long or has a line break")
	}
	if h.BearerToken != "" && h.BasicAuth != nil {
		return invalid("use basic auth or a bearer token, not both")
	}
	if err := checkRegexps("fail_if_body_matches", h.FailIfBodyMatches); err != nil {
		return err
	}
	if err := checkRegexps("fail_if_body_not_matches", h.FailIfBodyNotMatches); err != nil {
		return err
	}
	if len(h.FailIfHeaderNotMatches) > maxRegexps {
		return invalid("at most %d header expectations", maxRegexps)
	}
	for _, hm := range h.FailIfHeaderNotMatches {
		if !headerName.MatchString(hm.Header) {
			return invalid("header name %q is not valid", hm.Header)
		}
		if err := checkRegexps("fail_if_header_not_matches", []string{hm.Regexp}); err != nil {
			return err
		}
	}
	return nil
}

func (t *TCPConfig) validate() error {
	if err := checkProxy(t.ProxyURL, "socks5", "http"); err != nil {
		return err
	}
	if len(t.ServerName) > 253 {
		return invalid("server_name is too long")
	}
	if !t.TLS {
		t.InsecureSkipVerify, t.ServerName = false, ""
	}
	if len(t.QueryResponse) > maxSteps {
		return invalid("at most %d dialogue steps", maxSteps)
	}
	for i, s := range t.QueryResponse {
		if s.Send == "" && s.Expect == "" {
			return invalid("step %d: set send, expect or both", i+1)
		}
		if len(s.Send) > maxValueLen {
			return invalid("step %d: send is too long", i+1)
		}
		if s.Expect != "" {
			if err := checkRegexps(fmt.Sprintf("step %d expect", i+1), []string{s.Expect}); err != nil {
				return err
			}
		}
	}
	return nil
}

func (c *ICMPConfig) validate() error {
	if c.Count == 0 {
		c.Count = 3
	}
	if c.Count < 1 || c.Count > 10 {
		return invalid("count must be between 1 and 10")
	}
	if c.PayloadSize < 0 || c.PayloadSize > 1400 {
		return invalid("payload_size must be between 0 and 1400 bytes")
	}
	if c.MaxLossPercent != nil && (*c.MaxLossPercent < 0 || *c.MaxLossPercent > 100) {
		return invalid("max_loss_percent must be between 0 and 100")
	}
	return nil
}

func (d *DNSConfig) validate() error {
	d.QueryType = strings.ToUpper(strings.TrimSpace(d.QueryType))
	if d.QueryType == "" {
		d.QueryType = "A"
	}
	if !dnsTypes[d.QueryType] {
		return invalid("query_type must be one of A, AAAA, CNAME, MX, TXT, NS, SOA, SRV, PTR, CAA")
	}
	switch d.Transport {
	case "", "udp", "tcp":
	default:
		return invalid("transport must be udp or tcp")
	}
	if d.Server != "" {
		if _, err := hostPort(d.Server, 53); err != nil {
			return invalid("server must be host or host:port")
		}
	}
	for i, rc := range d.ValidRcodes {
		d.ValidRcodes[i] = strings.ToUpper(rc)
		if !rcodes[d.ValidRcodes[i]] {
			return invalid("rcode %q is not one of NOERROR, FORMERR, SERVFAIL, NXDOMAIN, NOTIMP, REFUSED", rc)
		}
	}
	return checkRegexps("answer_matches", d.AnswerMatches)
}

// hostPort splits "host[:port]" (IPv6 in brackets) and fills the default port.
func hostPort(s string, def int) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" || strings.ContainsAny(s, "/ \t") {
		return "", errors.New("empty or invalid")
	}
	host, port, err := net.SplitHostPort(s)
	if err != nil {
		// No port (or a bare IPv6).
		host, port = strings.Trim(s, "[]"), strconv.Itoa(def)
	}
	if host == "" {
		return "", errors.New("no host")
	}
	p, err := strconv.Atoi(port)
	if err != nil || p < 1 || p > 65535 {
		return "", errors.New("invalid port")
	}
	return net.JoinHostPort(host, port), nil
}

// hostLabel is a valid DNS name or IP address.
var hostLabel = regexp.MustCompile(`^([A-Za-z0-9_]([A-Za-z0-9_-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9_]([A-Za-z0-9_-]{0,61}[A-Za-z0-9])?\.?$`)

func validHost(h string) bool {
	if net.ParseIP(h) != nil {
		return true
	}
	return len(h) <= 253 && hostLabel.MatchString(h)
}

// CheckTarget validates a target for a prober and returns it normalized:
// http needs an http(s) URL, tcp host:port, icmp a host, dns a name.
func CheckTarget(p Prober, target string) (string, error) {
	target = strings.TrimSpace(target)
	if target == "" || len(target) > 2048 {
		return "", invalid("target must have 1 to 2048 characters")
	}
	switch p {
	case HTTP:
		if !strings.Contains(target, "://") {
			target = "https://" + target
		}
		u, err := url.Parse(target)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || !validHost(u.Hostname()) {
			return "", invalid("target must be an http:// or https:// URL")
		}
		if u.User != nil {
			return "", invalid("put credentials in the module (basic auth), not in the URL")
		}
		return u.String(), nil
	case TCP:
		host, port, err := net.SplitHostPort(target)
		if err != nil || !validHost(strings.Trim(host, "[]")) {
			return "", invalid("target must be host:port, for example db.example.com:5432")
		}
		if n, err := strconv.Atoi(port); err != nil || n < 1 || n > 65535 {
			return "", invalid("port must be between 1 and 65535")
		}
		return net.JoinHostPort(host, port), nil
	case ICMP:
		if !validHost(strings.Trim(target, "[]")) {
			return "", invalid("target must be a host name or an IP address")
		}
		return strings.Trim(target, "[]"), nil
	case DNS:
		name := strings.TrimSuffix(target, ".")
		if !validHost(name) {
			return "", invalid("target must be the name to resolve, for example example.com")
		}
		return name, nil
	}
	return "", invalid("unknown prober")
}

// Redacted returns a copy without secrets (passwords, tokens, proxy
// credentials), for API responses. Set flags say which ones exist.
func (m Module) Redacted() Module {
	out := m
	c := m.Config
	if c.HTTP != nil {
		h := *c.HTTP
		if h.BasicAuth != nil {
			ba := *h.BasicAuth
			if ba.Password != "" {
				ba.Password = Secret
			}
			h.BasicAuth = &ba
		}
		if h.BearerToken != "" {
			h.BearerToken = Secret
		}
		if len(h.Headers) > 0 {
			hs := make(map[string]string, len(h.Headers))
			for k, v := range h.Headers {
				if SensitiveHeader(k) && v != "" {
					v = Secret
				}
				hs[k] = v
			}
			h.Headers = hs
		}
		h.ProxyURL = redactURL(h.ProxyURL)
		c.HTTP = &h
	}
	if c.TCP != nil {
		t := *c.TCP
		t.ProxyURL = redactURL(t.ProxyURL)
		c.TCP = &t
	}
	out.Config = c
	return out
}

// Secret stands for a stored secret in API responses; sending it back keeps
// the stored value.
const Secret = "********"

func redactURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.User == nil {
		return raw
	}
	if _, has := u.User.Password(); has {
		u.User = url.UserPassword(u.User.Username(), "xxxxx")
		return strings.Replace(u.String(), "xxxxx", Secret, 1)
	}
	return raw
}

// KeepSecrets copies the stored secrets of prev into m where m carries the
// Secret placeholder (the user did not change them).
func (m *Module) KeepSecrets(prev Module) {
	if m.Config.HTTP != nil && prev.Config.HTTP != nil {
		h, p := m.Config.HTTP, prev.Config.HTTP
		if h.BasicAuth != nil && h.BasicAuth.Password == Secret && p.BasicAuth != nil {
			h.BasicAuth.Password = p.BasicAuth.Password
		}
		if h.BearerToken == Secret {
			h.BearerToken = p.BearerToken
		}
		for k, v := range h.Headers {
			if v == Secret {
				if pv, ok := p.Headers[k]; ok {
					h.Headers[k] = pv
				}
			}
		}
		if strings.Contains(h.ProxyURL, Secret) {
			h.ProxyURL = p.ProxyURL
		}
	}
	if m.Config.TCP != nil && prev.Config.TCP != nil && strings.Contains(m.Config.TCP.ProxyURL, Secret) {
		m.Config.TCP.ProxyURL = prev.Config.TCP.ProxyURL
	}
}

// SensitiveHeader reports whether a request header usually carries a secret
// (Authorization, Cookie, X-API-Key, X-Auth-Token...): its value is hidden in
// API responses like the bearer token and the basic auth password.
func SensitiveHeader(name string) bool {
	n := strings.ToLower(name)
	switch n {
	case "authorization", "proxy-authorization", "cookie":
		return true
	}
	for _, w := range []string{"key", "token", "secret", "auth", "password", "session", "signature"} {
		if strings.Contains(n, w) {
			return true
		}
	}
	return false
}

// HasCredentials reports whether checks with the module send a stored
// secret to the target: a bearer token, a basic auth password or a
// sensitive header. Such a module only goes to targets an admin chose
// (api/probes.go), or a member could send the secret to their own host.
func (m Module) HasCredentials() bool {
	h := m.Config.HTTP
	if h == nil {
		return false
	}
	if h.BearerToken != "" || (h.BasicAuth != nil && h.BasicAuth.Password != "") {
		return true
	}
	for k, v := range h.Headers {
		if v != "" && SensitiveHeader(k) {
			return true
		}
	}
	return false
}
