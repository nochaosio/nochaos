package probes

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/proxy"
)

func (r *Runner) tcp(ctx context.Context, m Module, target string, res *Result) error {
	cfg := m.Config.TCP
	if cfg == nil {
		cfg = &TCPConfig{}
	}
	host, port, err := net.SplitHostPort(target)
	if err != nil {
		return fmt.Errorf("target must be host:port: %w", err)
	}
	start := time.Now()
	var conn net.Conn
	if cfg.ProxyURL != "" {
		conn, err = r.dialProxy(ctx, cfg.ProxyURL, m.Config.IPProtocol, target, res)
		if err != nil {
			return err
		}
		res.Info.Phases.Connect = ms(time.Since(start))
	} else {
		ip, err := r.Guard.Resolve(ctx, host, m.Config.IPProtocol)
		if err != nil {
			return fmt.Errorf("resolving %s: %w", host, err)
		}
		resolved := time.Now()
		if net.ParseIP(host) == nil {
			res.Info.Phases.Resolve = ms(resolved.Sub(start))
		}
		res.IP = ip.String()
		conn, err = r.Guard.Dialer(30*time.Second).DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), port))
		if err != nil {
			return err
		}
		res.Info.Phases.Connect = ms(time.Since(resolved))
	}
	defer conn.Close()
	if dl, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	}
	if cfg.TLS {
		sni := cfg.ServerName
		if sni == "" && net.ParseIP(host) == nil {
			sni = host
		}
		t0 := time.Now()
		tc := tls.Client(conn, &tls.Config{ServerName: sni, InsecureSkipVerify: cfg.InsecureSkipVerify}) //nolint:gosec // the account asked for it
		if err := tc.HandshakeContext(ctx); err != nil {
			return fmt.Errorf("TLS handshake: %w", err)
		}
		res.Info.Phases.TLS = ms(time.Since(t0))
		st := tc.ConnectionState()
		certInfo(&st, res)
		conn = tc
	}
	if len(cfg.QueryResponse) > 0 {
		t0 := time.Now()
		err := dialogue(conn, cfg.QueryResponse, res)
		res.Info.Phases.Processing = ms(time.Since(t0))
		if err != nil {
			return err
		}
	}
	res.DurationMs = ms(time.Since(start))
	return nil
}

// dialogue runs the scripted exchange.
func dialogue(conn net.Conn, steps []Step, res *Result) error {
	rd := bufio.NewReaderSize(conn, 16<<10)
	for i, s := range steps {
		if s.Expect != "" {
			re := regexp.MustCompile(s.Expect)
			matched := false
			for n := 0; n < 1000 && !matched; n++ {
				line, err := rd.ReadString('\n')
				line = strings.TrimRight(line, "\r\n")
				if line != "" {
					res.Info.LastLine = truncate(line, 200)
				}
				if re.MatchString(line) {
					matched = true
					break
				}
				if err != nil {
					return fmt.Errorf("step %d: no line matched %q: %w", i+1, s.Expect, err)
				}
			}
			if !matched {
				return fmt.Errorf("step %d: no line matched %q", i+1, s.Expect)
			}
		}
		if s.Send != "" {
			msg := s.Send
			if !strings.HasSuffix(msg, "\n") {
				msg += "\n"
			}
			if _, err := conn.Write([]byte(msg)); err != nil {
				return fmt.Errorf("step %d: sending: %w", i+1, err)
			}
		}
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// guardedDialer adapts the guard to x/net/proxy's ContextDialer.
type guardedDialer struct {
	d      *net.Dialer
	family string
}

func (g guardedDialer) Dial(network, addr string) (net.Conn, error) {
	return g.DialContext(context.Background(), network, addr)
}

func (g guardedDialer) DialContext(ctx context.Context, _, addr string) (net.Conn, error) {
	return g.d.DialContext(ctx, networkFor(g.family), addr)
}

func networkFor(family string) string { return network(family) }

// dialProxy opens a tunnel to target through a SOCKS5 or HTTP (CONNECT)
// proxy. The proxy is dialed through the guard; the target is not.
func (r *Runner) dialProxy(ctx context.Context, raw, family, target string, res *Result) (net.Conn, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("invalid proxy URL: %w", err)
	}
	res.Info.Proxy = u.Host
	fwd := guardedDialer{d: r.Guard.Dialer(30 * time.Second), family: family}
	switch u.Scheme {
	case "socks5":
		d, err := proxy.FromURL(u, fwd)
		if err != nil {
			return nil, err
		}
		cd, ok := d.(proxy.ContextDialer)
		if !ok {
			return nil, errors.New("socks5 dialer without context support")
		}
		c, err := cd.DialContext(ctx, "tcp", target)
		if err != nil {
			return nil, fmt.Errorf("through proxy %s: %w", u.Host, err)
		}
		return c, nil
	case "http":
		addr := u.Host
		if u.Port() == "" {
			addr = net.JoinHostPort(u.Hostname(), "80")
		}
		c, err := fwd.DialContext(ctx, "tcp", addr)
		if err != nil {
			return nil, fmt.Errorf("connecting to proxy %s: %w", u.Host, err)
		}
		if dl, ok := ctx.Deadline(); ok {
			_ = c.SetDeadline(dl)
		}
		req := "CONNECT " + target + " HTTP/1.1\r\nHost: " + target + "\r\nUser-Agent: " + UserAgent + "\r\n"
		if u.User != nil {
			pw, _ := u.User.Password()
			req += "Proxy-Authorization: Basic " + base64.StdEncoding.EncodeToString([]byte(u.User.Username()+":"+pw)) + "\r\n"
		}
		req += "\r\n"
		if _, err := c.Write([]byte(req)); err != nil {
			c.Close()
			return nil, err
		}
		br := bufio.NewReader(c)
		resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
		if err != nil {
			c.Close()
			return nil, fmt.Errorf("proxy %s: %w", u.Host, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			c.Close()
			return nil, fmt.Errorf("proxy %s refused the tunnel: %s", u.Host, resp.Status)
		}
		if br.Buffered() > 0 {
			return &bufferedConn{Conn: c, r: br}, nil
		}
		return c, nil
	}
	return nil, fmt.Errorf("proxy scheme %q is not supported for tcp", u.Scheme)
}

type bufferedConn struct {
	net.Conn
	r *bufio.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) { return b.r.Read(p) }
