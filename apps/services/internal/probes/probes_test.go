package probes

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

// local lets the tests reach httptest servers on 127.0.0.1.
var local = &Runner{Guard: Guard{unguarded: true}, Location: "test"}

func run(t *testing.T, m Module, target string) Result {
	t.Helper()
	return local.Run(context.Background(), m, target, 5*time.Second)
}

func httpModule(c HTTPConfig) Module {
	return Module{Name: "t", Prober: HTTP, Config: Config{HTTP: &c}}
}

func TestHTTPSuccessRecordsPhasesAndStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.UserAgent() != UserAgent {
			t.Errorf("user agent %q", r.UserAgent())
		}
		w.Header().Set("X-Version", "v2.3")
		_, _ = io.WriteString(w, `{"status":"ok"}`)
	}))
	defer srv.Close()
	res := run(t, httpModule(HTTPConfig{
		FailIfBodyNotMatches:   []string{`"status":"ok"`},
		FailIfHeaderNotMatches: []HeaderMatch{{Header: "X-Version", Regexp: `^v2\.`}},
	}), srv.URL)
	if !res.Success || res.StatusCode != 200 || res.Error != "" {
		t.Fatalf("want success 200, got %+v", res)
	}
	if res.Info.Phases.Connect <= 0 || res.Info.Phases.Processing <= 0 || res.DurationMs <= 0 {
		t.Errorf("phases not recorded: %+v", res.Info.Phases)
	}
	if res.IP != "127.0.0.1" || res.Info.HTTPVersion != "HTTP/1.1" || res.Location != "test" {
		t.Errorf("ip %q version %q location %q", res.IP, res.Info.HTTPVersion, res.Location)
	}
}

func TestHTTPFailures(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/500":
			w.WriteHeader(500)
		case "/maintenance":
			_, _ = io.WriteString(w, "down for maintenance")
		case "/redirect":
			http.Redirect(w, r, "/final", http.StatusFound)
		case "/final":
			_, _ = io.WriteString(w, "final")
		case "/auth":
			u, p, ok := r.BasicAuth()
			if !ok || u != "bob" || p != "s3cret" {
				w.WriteHeader(401)
			}
		case "/post":
			b, _ := io.ReadAll(r.Body)
			if r.Method != http.MethodPost || string(b) != `{"q":1}` || r.Header.Get("Content-Type") != "application/json" {
				w.WriteHeader(400)
			}
		}
	}))
	defer srv.Close()
	cases := []struct {
		name, path string
		cfg        HTTPConfig
		ok         bool
		err        string
	}{
		{"500 is down", "/500", HTTPConfig{}, false, "status 500, expected 2xx"},
		{"500 accepted when listed", "/500", HTTPConfig{ValidStatusCodes: []int{500}}, true, ""},
		{"body must not match", "/maintenance", HTTPConfig{FailIfBodyMatches: []string{"maintenance"}}, false, `the body matches "maintenance"`},
		{"redirect followed", "/redirect", HTTPConfig{FailIfBodyNotMatches: []string{"^final$"}}, true, ""},
		{"redirect not followed", "/redirect", HTTPConfig{NoFollowRedirects: true}, false, "status 302"},
		{"basic auth", "/auth", HTTPConfig{BasicAuth: &BasicAuth{Username: "bob", Password: "s3cret"}}, true, ""},
		{"basic auth wrong", "/auth", HTTPConfig{BasicAuth: &BasicAuth{Username: "bob", Password: "no"}}, false, "status 401"},
		{"post body and headers", "/post", HTTPConfig{Method: "POST", Body: `{"q":1}`, Headers: map[string]string{"Content-Type": "application/json"}}, true, ""},
		{"plain http with fail_if_not_ssl", "/final", HTTPConfig{FailIfNotSSL: true}, false, "did not come over TLS"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := run(t, httpModule(c.cfg), srv.URL+c.path)
			if res.Success != c.ok || !strings.Contains(res.Error, c.err) {
				t.Fatalf("want ok=%v err~%q, got ok=%v err=%q", c.ok, c.err, res.Success, res.Error)
			}
		})
	}
	res := run(t, httpModule(HTTPConfig{}), srv.URL+"/redirect")
	if res.Info.Redirects != 1 || !strings.HasSuffix(res.Info.FinalURL, "/final") {
		t.Errorf("redirect info: %+v", res.Info)
	}
}

func TestHTTPSCertificate(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	res := run(t, httpModule(HTTPConfig{}), srv.URL)
	if res.Success || !strings.Contains(res.Error, "TLS certificate rejected") {
		t.Fatalf("a self-signed certificate must fail: %+v", res)
	}
	res = run(t, httpModule(HTTPConfig{InsecureSkipVerify: true, FailIfSSL: false}), srv.URL)
	if !res.Success || res.CertExpiry == nil || res.Info.TLSVersion == "" || res.Info.Phases.TLS <= 0 {
		t.Fatalf("insecure_skip_verify must pass and report the certificate: %+v", res)
	}
	res = run(t, httpModule(HTTPConfig{InsecureSkipVerify: true, FailIfSSL: true}), srv.URL)
	if res.Success {
		t.Fatal("fail_if_ssl must fail over TLS")
	}
}

func TestHTTPThroughProxy(t *testing.T) {
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "via proxy")
	}))
	defer origin.Close()
	var proxied int
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxied++
		if r.Header.Get("Proxy-Authorization") == "" {
			w.Header().Set("Proxy-Authenticate", "Basic")
			w.WriteHeader(http.StatusProxyAuthRequired)
			return
		}
		resp, err := http.Get(r.URL.String())
		if err != nil {
			w.WriteHeader(502)
			return
		}
		defer resp.Body.Close()
		_, _ = io.Copy(w, resp.Body)
	}))
	defer proxy.Close()
	pu, _ := url.Parse(proxy.URL)
	pu.User = url.UserPassword("u", "p")
	res := run(t, httpModule(HTTPConfig{ProxyURL: pu.String(), FailIfBodyNotMatches: []string{"via proxy"}}), origin.URL)
	if !res.Success || proxied != 1 || res.Info.Proxy == "" {
		t.Fatalf("want success through the proxy, got %+v (proxied %d)", res, proxied)
	}
	res = run(t, httpModule(HTTPConfig{ProxyURL: proxy.URL}), origin.URL)
	if res.Success || !strings.Contains(res.Error, "407") {
		t.Fatalf("without credentials the proxy answers 407: %+v", res)
	}
}

func TestTCPConnectDialogueAndProxy(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_, _ = io.WriteString(c, "220 mail.example.com ESMTP ready\r\n")
				line, _ := bufio.NewReader(c).ReadString('\n')
				if strings.HasPrefix(line, "EHLO") {
					_, _ = io.WriteString(c, "250-mail.example.com\r\n250 OK\r\n")
				}
			}(c)
		}
	}()
	addr := ln.Addr().String()
	tcp := func(c TCPConfig) Module { return Module{Name: "t", Prober: TCP, Config: Config{TCP: &c}} }

	if res := run(t, tcp(TCPConfig{}), addr); !res.Success || res.Info.Phases.Connect <= 0 {
		t.Fatalf("connect: %+v", res)
	}
	smtp := []Step{{Expect: "^220 "}, {Send: "EHLO prober.example.com"}, {Expect: "^250 OK"}}
	if res := run(t, tcp(TCPConfig{QueryResponse: smtp}), addr); !res.Success || res.Info.LastLine != "250 OK" {
		t.Fatalf("dialogue: %+v", res)
	}
	bad := []Step{{Expect: "^220 "}, {Send: "EHLO x"}, {Expect: "^554"}}
	if res := run(t, tcp(TCPConfig{QueryResponse: bad}), addr); res.Success || !strings.Contains(res.Error, "step 3") {
		t.Fatalf("a dialogue that does not match must fail at its step: %+v", res)
	}
	closed, _ := net.Listen("tcp", "127.0.0.1:0")
	closedAddr := closed.Addr().String()
	closed.Close()
	if res := run(t, tcp(TCPConfig{}), closedAddr); res.Success || !strings.Contains(res.Error, "refused") {
		t.Fatalf("a closed port must fail: %+v", res)
	}

	// An HTTP CONNECT proxy in front of the same server.
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodConnect {
			w.WriteHeader(405)
			return
		}
		up, err := net.Dial("tcp", r.Host)
		if err != nil {
			w.WriteHeader(502)
			return
		}
		hj, _ := w.(http.Hijacker)
		w.WriteHeader(200)
		c, buf, _ := hj.Hijack()
		_ = buf.Flush()
		go func() { _, _ = io.Copy(up, c) }()
		_, _ = io.Copy(c, up)
		c.Close()
		up.Close()
	}))
	defer proxy.Close()
	res := run(t, tcp(TCPConfig{ProxyURL: proxy.URL, QueryResponse: smtp}), addr)
	if !res.Success || res.Info.Proxy == "" {
		t.Fatalf("dialogue through an HTTP CONNECT proxy: %+v", res)
	}
}

func TestTCPTLSReportsCertificate(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	addr := strings.TrimPrefix(srv.URL, "https://")
	m := Module{Name: "t", Prober: TCP, Config: Config{TCP: &TCPConfig{TLS: true}}}
	if res := run(t, m, addr); res.Success {
		t.Fatal("an untrusted certificate must fail the handshake")
	}
	m.Config.TCP.InsecureSkipVerify = true
	res := run(t, m, addr)
	if !res.Success || res.CertExpiry == nil || res.Info.Phases.TLS <= 0 {
		t.Fatalf("tls: %+v", res)
	}
}

// fakeDNS answers A queries for example.test with 192.0.2.10 and NXDOMAIN
// for anything else.
func fakeDNS(t *testing.T) string {
	t.Helper()
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pc.Close() })
	go func() {
		buf := make([]byte, 1500)
		for {
			n, addr, err := pc.ReadFrom(buf)
			if err != nil {
				return
			}
			var q dnsmessage.Message
			if q.Unpack(buf[:n]) != nil || len(q.Questions) != 1 {
				continue
			}
			resp := dnsmessage.Message{Header: dnsmessage.Header{ID: q.ID, Response: true, RecursionAvailable: true}, Questions: q.Questions}
			if q.Questions[0].Name.String() == "example.test." && q.Questions[0].Type == dnsmessage.TypeA {
				resp.Answers = []dnsmessage.Resource{{
					Header: dnsmessage.ResourceHeader{Name: q.Questions[0].Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 300},
					Body:   &dnsmessage.AResource{A: [4]byte{192, 0, 2, 10}},
				}}
			} else if q.Questions[0].Name.String() != "example.test." {
				resp.RCode = dnsmessage.RCodeNameError
			}
			out, _ := resp.Pack()
			_, _ = pc.WriteTo(out, addr)
		}
	}()
	return pc.LocalAddr().String()
}

func TestDNS(t *testing.T) {
	server := fakeDNS(t)
	dns := func(c DNSConfig) Module {
		c.Server = server
		return Module{Name: "t", Prober: DNS, Config: Config{DNS: &c}}
	}
	res := run(t, dns(DNSConfig{QueryType: "A", FailIfNoAnswer: true, AnswerMatches: []string{`IN A 192\.0\.2\.10$`}}), "example.test")
	if !res.Success || res.Info.Rcode != "NOERROR" || len(res.Info.Answers) != 1 {
		t.Fatalf("A record: %+v", res)
	}
	if res.Info.Answers[0] != "example.test. 300 IN A 192.0.2.10" {
		t.Errorf("answer format %q", res.Info.Answers[0])
	}
	if res := run(t, dns(DNSConfig{}), "missing.test"); res.Success || !strings.Contains(res.Error, "rcode NXDOMAIN") {
		t.Fatalf("nxdomain must fail: %+v", res)
	}
	if res := run(t, dns(DNSConfig{ValidRcodes: []string{"NXDOMAIN"}}), "missing.test"); !res.Success {
		t.Fatalf("nxdomain accepted when listed: %+v", res)
	}
	if res := run(t, dns(DNSConfig{QueryType: "AAAA", FailIfNoAnswer: true}), "example.test"); res.Success || !strings.Contains(res.Error, "no AAAA record") {
		t.Fatalf("no answer must fail: %+v", res)
	}
	if res := run(t, dns(DNSConfig{AnswerMatches: []string{"203\\.0\\.113"}}), "example.test"); res.Success {
		t.Fatalf("answer_matches must fail when nothing matches: %+v", res)
	}
}

func TestICMPLoopback(t *testing.T) {
	m := Module{Name: "t", Prober: ICMP, Config: Config{ICMP: &ICMPConfig{Count: 2}}}
	res := run(t, m, "127.0.0.1")
	if strings.Contains(res.Error, "not available") {
		t.Skip("no ICMP socket in this environment:", res.Error)
	}
	if !res.Success || res.Info.Sent != 2 || res.Info.Received != 2 || res.Info.LossPct != 0 {
		t.Fatalf("ping 127.0.0.1: %+v", res)
	}
}

func TestGuardRefusesPrivateAddresses(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	strict := &Runner{}
	for _, c := range []struct {
		m      Module
		target string
	}{
		{httpModule(HTTPConfig{}), srv.URL},
		{httpModule(HTTPConfig{}), "http://localhost:" + strings.Split(srv.URL, ":")[2]},
		{Module{Prober: TCP, Config: Config{TCP: &TCPConfig{}}}, strings.TrimPrefix(srv.URL, "http://")},
		{Module{Prober: ICMP, Config: Config{ICMP: &ICMPConfig{}}}, "10.0.0.1"},
		{Module{Prober: DNS, Config: Config{DNS: &DNSConfig{Server: "169.254.169.254"}}}, "example.com"},
		// A public proxy cannot be a way around the guard: the proxy itself is checked.
		{httpModule(HTTPConfig{ProxyURL: "http://127.0.0.1:3128"}), "http://example.com"},
	} {
		res := strict.Run(context.Background(), c.m, c.target, 2*time.Second)
		if res.Success || !strings.Contains(res.Error, "private or reserved") {
			t.Errorf("%s %s: want refused, got %+v", c.m.Prober, c.target, res)
		}
	}
	for _, ip := range []string{"8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"} {
		if !(Guard{}).Allowed(netip.MustParseAddr(ip)) {
			t.Errorf("%s is public", ip)
		}
	}
	for _, ip := range []string{"127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1", "0.0.0.0"} {
		if (Guard{}).Allowed(netip.MustParseAddr(ip)) {
			t.Errorf("%s must be refused", ip)
		}
	}
}

func TestTimeoutIsReported(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(3 * time.Second):
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	res := local.Run(context.Background(), httpModule(HTTPConfig{}), srv.URL, 300*time.Millisecond)
	if res.Success || !strings.Contains(res.Error, "timed out after 300ms") {
		t.Fatalf("timeout: %+v", res)
	}
	if res.DurationMs < 250 || res.DurationMs > 2000 {
		t.Errorf("duration %v ms", res.DurationMs)
	}
}

func TestModuleValidation(t *testing.T) {
	bad := []Module{
		{Name: "http_2xx", Prober: HTTP},  // built-in name
		{Name: "X", Prober: HTTP},         // uppercase
		{Name: "ok-name", Prober: "smtp"}, // unknown prober
		{Name: "ok-name", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{Method: "TRACE"}}},
		{Name: "ok-name", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{ProxyURL: "ftp://p:21"}}},
		{Name: "ok-name", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{FailIfBodyMatches: []string{"("}}}},
		{Name: "ok-name", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{Headers: map[string]string{"X-A": "a\r\nInjected: 1"}}}},
		{Name: "ok-name", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{BearerToken: "t", BasicAuth: &BasicAuth{Username: "u"}}}},
		{Name: "ok-name", Prober: TCP, Config: Config{TCP: &TCPConfig{QueryResponse: []Step{{}}}}},
		{Name: "ok-name", Prober: ICMP, Config: Config{ICMP: &ICMPConfig{Count: 50}}},
		{Name: "ok-name", Prober: DNS, Config: Config{DNS: &DNSConfig{QueryType: "AXFR"}}},
		{Name: "ok-name", Prober: DNS, Config: Config{DNS: &DNSConfig{ValidRcodes: []string{"BOGUS"}}}},
	}
	for i, m := range bad {
		if err := m.Validate(); err == nil {
			t.Errorf("case %d (%s %s) must be rejected", i, m.Name, m.Prober)
		}
	}
	m := Module{Name: "api-health", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{Method: "post"}, TCP: &TCPConfig{TLS: true}}}
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	if m.Config.HTTP.Method != "POST" || m.Config.TCP != nil {
		t.Errorf("not normalized: %+v", m.Config)
	}
}

func TestCheckTarget(t *testing.T) {
	ok := map[Prober][][2]string{
		HTTP: {{"example.com/health", "https://example.com/health"}, {"http://example.com:8080", "http://example.com:8080"}},
		TCP:  {{"db.example.com:5432", "db.example.com:5432"}, {"[2001:db8::1]:443", "[2001:db8::1]:443"}},
		ICMP: {{"example.com", "example.com"}, {"8.8.8.8", "8.8.8.8"}},
		DNS:  {{"example.com.", "example.com"}},
	}
	for p, list := range ok {
		for _, c := range list {
			got, err := CheckTarget(p, c[0])
			if err != nil || got != c[1] {
				t.Errorf("%s %q: got %q, %v", p, c[0], got, err)
			}
		}
	}
	bad := map[Prober][]string{
		HTTP: {"ftp://example.com", "https://user:pw@example.com", "https://"},
		TCP:  {"example.com", "example.com:0", "example.com:99999"},
		ICMP: {"example.com:80", "not a host"},
		DNS:  {"exa mple.com"},
	}
	for p, list := range bad {
		for _, target := range list {
			if _, err := CheckTarget(p, target); err == nil {
				t.Errorf("%s %q must be rejected", p, target)
			}
		}
	}
}

func TestRedactAndKeepSecrets(t *testing.T) {
	stored := Module{Name: "m", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{
		BasicAuth: &BasicAuth{Username: "bob", Password: "pw"}, ProxyURL: "http://u:proxypw@proxy:3128",
	}}}
	red := stored.Redacted()
	if red.Config.HTTP.BasicAuth.Password != Secret || strings.Contains(red.Config.HTTP.ProxyURL, "proxypw") {
		t.Fatalf("secrets leak: %+v", red.Config.HTTP)
	}
	if stored.Config.HTTP.BasicAuth.Password != "pw" {
		t.Fatal("Redacted changed the original")
	}
	back := red
	back.KeepSecrets(stored)
	if back.Config.HTTP.BasicAuth.Password != "pw" || back.Config.HTTP.ProxyURL != "http://u:proxypw@proxy:3128" {
		t.Fatalf("placeholders not restored: %+v", back.Config.HTTP)
	}
}

func TestBuiltinsAreValid(t *testing.T) {
	for _, m := range Builtins {
		c := m
		c.Name = "copy-of-" + strings.ReplaceAll(m.Name, "_", "-")
		if err := c.Validate(); err != nil {
			t.Errorf("built-in %s: %v", m.Name, err)
		}
	}
}

func TestSensitiveHeadersAreSecrets(t *testing.T) {
	stored := Module{Name: "m", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{
		Headers: map[string]string{"X-API-Key": "k3y", "Accept": "application/json"},
	}}}
	if !stored.HasCredentials() {
		t.Fatal("an API key header is a credential")
	}
	red := stored.Redacted()
	if red.Config.HTTP.Headers["X-API-Key"] != Secret || red.Config.HTTP.Headers["Accept"] != "application/json" {
		t.Fatalf("headers: %+v", red.Config.HTTP.Headers)
	}
	if stored.Config.HTTP.Headers["X-API-Key"] != "k3y" {
		t.Fatal("Redacted changed the original")
	}
	back := red
	back.KeepSecrets(stored)
	if back.Config.HTTP.Headers["X-API-Key"] != "k3y" {
		t.Fatalf("header placeholder not restored: %+v", back.Config.HTTP.Headers)
	}
	plain := Module{Name: "p", Prober: HTTP, Config: Config{HTTP: &HTTPConfig{Headers: map[string]string{"Accept": "text/html"}}}}
	if plain.HasCredentials() {
		t.Fatal("Accept is not a credential")
	}
	for _, m := range []Module{
		{Prober: HTTP, Config: Config{HTTP: &HTTPConfig{BearerToken: "t"}}},
		{Prober: HTTP, Config: Config{HTTP: &HTTPConfig{BasicAuth: &BasicAuth{Username: "u", Password: "p"}}}},
	} {
		if !m.HasCredentials() {
			t.Fatalf("credentials not seen: %+v", m.Config.HTTP)
		}
	}
}
