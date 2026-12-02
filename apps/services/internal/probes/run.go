package probes

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"
)

// Phases are the parts of a check, in milliseconds. A zero phase did not
// happen (no TLS on plain HTTP, no resolution for an IP literal).
type Phases struct {
	Resolve    float64 `json:"resolve_ms,omitempty"`
	Connect    float64 `json:"connect_ms,omitempty"`
	TLS        float64 `json:"tls_ms,omitempty"`
	Processing float64 `json:"processing_ms,omitempty"` // request sent to first byte
	Transfer   float64 `json:"transfer_ms,omitempty"`   // first byte to end of body
}

// Info is what the prober saw besides success and duration. Only the fields
// of the module's prober are set.
type Info struct {
	Phases Phases `json:"phases"`
	// http
	HTTPVersion string `json:"http_version,omitempty"`
	Redirects   int    `json:"redirects,omitempty"`
	BodyBytes   int64  `json:"body_bytes,omitempty"`
	FinalURL    string `json:"final_url,omitempty"`
	// tls (http and tcp)
	TLSVersion  string `json:"tls_version,omitempty"`
	CertSubject string `json:"cert_subject,omitempty"`
	CertIssuer  string `json:"cert_issuer,omitempty"`
	// icmp
	Sent     int     `json:"sent,omitempty"`
	Received int     `json:"received,omitempty"`
	LossPct  float64 `json:"loss_pct,omitempty"`
	RTTMin   float64 `json:"rtt_min_ms,omitempty"`
	RTTMax   float64 `json:"rtt_max_ms,omitempty"`
	// dns
	Rcode   string   `json:"rcode,omitempty"`
	Answers []string `json:"answers,omitempty"`
	// tcp dialogue: the last line read
	LastLine string `json:"last_line,omitempty"`
	// Through a proxy: the proxy host (the target is not dialed directly).
	Proxy string `json:"proxy,omitempty"`
}

// Result is one check.
type Result struct {
	At         time.Time  `json:"at"`
	Success    bool       `json:"success"`
	DurationMs float64    `json:"duration_ms"`
	StatusCode int        `json:"status_code,omitempty"`
	Error      string     `json:"error,omitempty"`
	CertExpiry *time.Time `json:"cert_expiry,omitempty"`
	IP         string     `json:"ip,omitempty"`
	Location   string     `json:"location,omitempty"`
	Info       Info       `json:"info"`
}

// Runner checks targets.
type Runner struct {
	Guard    Guard
	Location string
	// MaxBody caps how much of an HTTP body is read for the expressions.
	MaxBody int64
}

const defaultMaxBody = 1 << 20

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

// Run checks target with module, within timeout. It never panics and
// always returns a Result; a failed check has Success false and Error set.
func (r *Runner) Run(ctx context.Context, m Module, target string, timeout time.Duration) (res Result) {
	start := time.Now()
	res.At = start.UTC()
	res.Location = r.Location
	defer func() {
		if p := recover(); p != nil {
			res.Success, res.Error = false, fmt.Sprintf("internal error: %v", p)
		}
		if res.DurationMs == 0 {
			res.DurationMs = ms(time.Since(start))
		}
		res.Error = cleanError(res.Error)
	}()
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var err error
	switch m.Prober {
	case HTTP:
		err = r.http(ctx, m, target, &res)
	case TCP:
		err = r.tcp(ctx, m, target, &res)
	case ICMP:
		err = r.icmp(ctx, m, target, &res)
	case DNS:
		err = r.dns(ctx, m, target, &res)
	default:
		err = fmt.Errorf("unknown prober %q", m.Prober)
	}
	if err != nil {
		res.Success = false
		res.Error = describe(err, timeout)
		return res
	}
	res.Success = true
	return res
}

// describe turns an error into the sentence the portal shows.
func describe(err error, timeout time.Duration) string {
	var ne net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &ne) && ne.Timeout():
		return fmt.Sprintf("timed out after %s: %v", timeout, err)
	}
	return err.Error()
}

// cleanError keeps errors short and on one line.
func cleanError(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > 500 {
		s = s[:497] + "..."
	}
	return s
}
