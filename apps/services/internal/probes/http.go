package probes

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

// UserAgent identifies the prober to the sites it checks.
const UserAgent = "nochaos-prober/1.0 (+https://docs.nochaos.io/synthetics)"

const maxRedirects = 10

func network(family string) string {
	switch family {
	case "ip4":
		return "tcp4"
	case "ip6":
		return "tcp6"
	}
	return "tcp"
}

// tlsVersion names a negotiated TLS version.
func tlsVersion(v uint16) string {
	switch v {
	case tls.VersionTLS10:
		return "TLS 1.0"
	case tls.VersionTLS11:
		return "TLS 1.1"
	case tls.VersionTLS12:
		return "TLS 1.2"
	case tls.VersionTLS13:
		return "TLS 1.3"
	}
	return fmt.Sprintf("0x%04x", v)
}

// certInfo records the chain's earliest expiry (what blackbox calls
// probe_ssl_earliest_cert_expiry) and the leaf's subject and issuer.
func certInfo(state *tls.ConnectionState, res *Result) {
	if state == nil || len(state.PeerCertificates) == 0 {
		return
	}
	res.Info.TLSVersion = tlsVersion(state.Version)
	leaf := state.PeerCertificates[0]
	res.Info.CertSubject = leaf.Subject.CommonName
	if res.Info.CertSubject == "" && len(leaf.DNSNames) > 0 {
		res.Info.CertSubject = leaf.DNSNames[0]
	}
	res.Info.CertIssuer = leaf.Issuer.CommonName
	earliest := leaf.NotAfter
	for _, c := range state.PeerCertificates[1:] {
		if c.NotAfter.Before(earliest) {
			earliest = c.NotAfter
		}
	}
	e := earliest.UTC()
	res.CertExpiry = &e
}

func (r *Runner) http(ctx context.Context, m Module, target string, res *Result) error {
	cfg := m.Config.HTTP
	if cfg == nil {
		cfg = &HTTPConfig{}
	}
	u, err := url.Parse(target)
	if err != nil {
		return fmt.Errorf("invalid URL: %w", err)
	}
	dialer := r.Guard.Dialer(30 * time.Second)
	fam := network(m.Config.IPProtocol)
	tr := &http.Transport{
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, fam, addr)
		},
		TLSClientConfig:        &tls.Config{InsecureSkipVerify: cfg.InsecureSkipVerify, ServerName: cfg.ServerName}, //nolint:gosec // the account asked for it (self-signed targets)
		DisableKeepAlives:      true,
		ForceAttemptHTTP2:      true,
		ResponseHeaderTimeout:  0,
		MaxResponseHeaderBytes: 64 << 10,
	}
	defer tr.CloseIdleConnections()
	if cfg.ProxyURL != "" {
		pu, err := url.Parse(cfg.ProxyURL)
		if err != nil {
			return fmt.Errorf("invalid proxy URL: %w", err)
		}
		tr.Proxy = http.ProxyURL(pu)
		res.Info.Proxy = pu.Host
	}
	redirects := 0
	client := &http.Client{
		Transport: tr,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if cfg.NoFollowRedirects {
				return http.ErrUseLastResponse
			}
			if len(via) >= maxRedirects {
				return fmt.Errorf("stopped after %d redirects", maxRedirects)
			}
			redirects++
			// The original request's auth goes along only on the same host.
			return nil
		},
	}

	// Timings of the last request (a redirect starts a new one).
	var (
		dnsStart, dnsDone, connStart, connDone, tlsStart, tlsDone, wrote, firstByte time.Time
		remote                                                                      string
	)
	trace := &httptrace.ClientTrace{
		GetConn: func(string) {
			dnsStart, dnsDone, connStart, connDone, tlsStart, tlsDone, wrote, firstByte = time.Time{}, time.Time{}, time.Time{}, time.Time{}, time.Time{}, time.Time{}, time.Time{}, time.Time{}
		},
		DNSStart:          func(httptrace.DNSStartInfo) { dnsStart = time.Now() },
		DNSDone:           func(httptrace.DNSDoneInfo) { dnsDone = time.Now() },
		ConnectStart:      func(string, string) { connStart = time.Now() },
		ConnectDone:       func(_, addr string, _ error) { connDone = time.Now(); remote = addr },
		TLSHandshakeStart: func() { tlsStart = time.Now() },
		TLSHandshakeDone:  func(tls.ConnectionState, error) { tlsDone = time.Now() },
		GotConn: func(info httptrace.GotConnInfo) {
			if a := info.Conn.RemoteAddr(); a != nil {
				remote = a.String()
			}
		},
		WroteRequest:         func(httptrace.WroteRequestInfo) { wrote = time.Now() },
		GotFirstResponseByte: func() { firstByte = time.Now() },
	}

	var body io.Reader
	if cfg.Body != "" {
		body = strings.NewReader(cfg.Body)
	}
	req, err := http.NewRequestWithContext(httptrace.WithClientTrace(ctx, trace), cfg.Method, u.String(), body)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", UserAgent)
	for k, v := range cfg.Headers {
		if strings.EqualFold(k, "Host") {
			req.Host = v
			continue
		}
		req.Header.Set(k, v)
	}
	if cfg.BasicAuth != nil {
		req.SetBasicAuth(cfg.BasicAuth.Username, cfg.BasicAuth.Password)
	}
	if cfg.BearerToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.BearerToken)
	}

	start := time.Now()
	resp, err := client.Do(req)
	if remote != "" {
		if h, _, e := net.SplitHostPort(remote); e == nil {
			res.IP = h
		}
	}
	if err != nil {
		var cv *tls.CertificateVerificationError
		var ue x509.UnknownAuthorityError
		var he x509.HostnameError
		var ie x509.CertificateInvalidError
		switch {
		case errors.As(err, &cv), errors.As(err, &ue), errors.As(err, &he), errors.As(err, &ie):
			return fmt.Errorf("TLS certificate rejected: %w", unwrapURL(err))
		}
		return unwrapURL(err)
	}
	defer resp.Body.Close()
	res.StatusCode = resp.StatusCode
	res.Info.HTTPVersion = resp.Proto
	res.Info.Redirects = redirects
	if resp.Request != nil && resp.Request.URL != nil && redirects > 0 {
		res.Info.FinalURL = resp.Request.URL.String()
	}
	certInfo(resp.TLS, res)

	limit := r.MaxBody
	if limit <= 0 {
		limit = defaultMaxBody
	}
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, limit))
	end := time.Now()
	res.Info.BodyBytes = int64(len(data))

	ph := &res.Info.Phases
	if !dnsStart.IsZero() && !dnsDone.IsZero() {
		ph.Resolve = ms(dnsDone.Sub(dnsStart))
	}
	if !connStart.IsZero() && !connDone.IsZero() {
		ph.Connect = ms(connDone.Sub(connStart))
	}
	if !tlsStart.IsZero() && !tlsDone.IsZero() {
		ph.TLS = ms(tlsDone.Sub(tlsStart))
	}
	if !wrote.IsZero() && !firstByte.IsZero() {
		ph.Processing = ms(firstByte.Sub(wrote))
	}
	if !firstByte.IsZero() {
		ph.Transfer = ms(end.Sub(firstByte))
	}
	res.DurationMs = ms(end.Sub(start))

	if readErr != nil && !errors.Is(readErr, io.EOF) {
		return fmt.Errorf("reading the body: %w", readErr)
	}
	if !statusOK(resp.StatusCode, cfg.ValidStatusCodes) {
		if len(cfg.ValidStatusCodes) == 0 {
			return fmt.Errorf("status %d, expected 2xx", resp.StatusCode)
		}
		return fmt.Errorf("status %d, expected one of %s", resp.StatusCode, joinInts(cfg.ValidStatusCodes))
	}
	isTLS := resp.TLS != nil
	if cfg.FailIfSSL && isTLS {
		return errors.New("the response came over TLS (fail_if_ssl)")
	}
	if cfg.FailIfNotSSL && !isTLS {
		return errors.New("the response did not come over TLS (fail_if_not_ssl)")
	}
	for _, re := range cfg.FailIfBodyMatches {
		if regexp.MustCompile(re).Match(data) {
			return fmt.Errorf("the body matches %q", re)
		}
	}
	for _, re := range cfg.FailIfBodyNotMatches {
		if !regexp.MustCompile(re).Match(data) {
			return fmt.Errorf("the body does not match %q", re)
		}
	}
	for _, hm := range cfg.FailIfHeaderNotMatches {
		v := resp.Header.Values(hm.Header)
		re := regexp.MustCompile(hm.Regexp)
		if !slices.ContainsFunc(v, re.MatchString) {
			return fmt.Errorf("header %s does not match %q", hm.Header, hm.Regexp)
		}
	}
	return nil
}

func statusOK(code int, valid []int) bool {
	if len(valid) == 0 {
		return code >= 200 && code < 300
	}
	return slices.Contains(valid, code)
}

func joinInts(v []int) string {
	s := make([]string, len(v))
	for i, n := range v {
		s[i] = fmt.Sprint(n)
	}
	return strings.Join(s, ", ")
}

// unwrapURL drops the "Get \"https://...\": " prefix url.Error adds: the
// portal shows the target next to the error already.
func unwrapURL(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return ue.Err
	}
	return err
}
