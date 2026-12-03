// Package dataexport copies an organization's telemetry to its own
// S3-compatible bucket (issue #35, docs/data-export.md).
//
// It runs in its own service (cmd/data-export) with its own Kafka consumer
// group, next to tenant-router and the Flink jobs, never in front of them:
// a slow, wrong or deleted bucket costs the export of that organization,
// never ingestion, the stores or another organization.
//
// Inside <bucket>/<prefix>/ every signal has its folder (logs, metrics,
// spans, events) with Hive-style partitions by environment and UTC hour:
//
//	<prefix>/logs/env=production/year=2026/month=12/day=02/hour=21/20261202T210500Z-<writer>-000001.jsonl.gz
package dataexport

import (
	"errors"
	"fmt"
	"net"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// Signal is one of the four folders of the bucket.
type Signal string

const (
	Logs    Signal = "logs"
	Metrics Signal = "metrics"
	Spans   Signal = "spans"
	Events  Signal = "events"
)

// AllSignals is every signal, in the order the portal lists them.
var AllSignals = []Signal{Logs, Metrics, Spans, Events}

// Destination is one organization's bucket. SecretKey is in clear text only
// in memory; PostgreSQL keeps it sealed (Cipher).
type Destination struct {
	TenantID    string   `json:"-"`
	Enabled     bool     `json:"enabled"`
	Endpoint    string   `json:"endpoint"` // host[:port], no scheme
	Region      string   `json:"region"`
	Bucket      string   `json:"bucket"`
	Prefix      string   `json:"prefix"` // folder inside the bucket, "" for the root
	PathStyle   bool     `json:"path_style"`
	UseTLS      bool     `json:"use_tls"`
	Signals     []Signal `json:"signals"`
	AccessKeyID string   `json:"access_key_id"`
	SecretKey   string   `json:"-"`
	// UpdatedAt identifies the version of the configuration: a cached
	// client is rebuilt when it changes.
	UpdatedAt time.Time `json:"updated_at"`
}

// Status is what the data-export service last saw of a destination.
type Status struct {
	LastSuccessAt   *time.Time `json:"last_success_at"`
	LastError       string     `json:"last_error"`
	LastErrorAt     *time.Time `json:"last_error_at"`
	ExportedBytes   int64      `json:"exported_bytes"`
	ExportedObjects int64      `json:"exported_objects"`
}

// ValidationError is a configuration the user must fix (HTTP 400).
type ValidationError struct{ Msg string }

func (e ValidationError) Error() string { return e.Msg }

func invalid(format string, a ...any) error { return ValidationError{Msg: fmt.Sprintf(format, a...)} }

// S3 bucket naming rules (also accepted by MinIO, R2, B2, Ceph, Garage).
var bucketRe = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)

// A prefix is folders of safe characters: no "..", no empty segment.
var prefixSegRe = regexp.MustCompile(`^[A-Za-z0-9!_.*'()=-]{1,128}$`)

// Normalize trims the fields and fills the defaults, before Validate.
func (d *Destination) Normalize() {
	d.Endpoint = strings.TrimSpace(d.Endpoint)
	for _, scheme := range []string{"https://", "http://"} {
		if rest, ok := strings.CutPrefix(strings.ToLower(d.Endpoint), scheme); ok {
			d.UseTLS = scheme == "https://"
			d.Endpoint = d.Endpoint[len(d.Endpoint)-len(rest):]
		}
	}
	d.Endpoint = strings.TrimRight(d.Endpoint, "/")
	d.Region = strings.TrimSpace(d.Region)
	d.Bucket = strings.TrimSpace(d.Bucket)
	d.Prefix = strings.Trim(strings.TrimSpace(d.Prefix), "/")
	d.AccessKeyID = strings.TrimSpace(d.AccessKeyID)
	if len(d.Signals) == 0 {
		d.Signals = slices.Clone(AllSignals)
	}
	slices.Sort(d.Signals)
	d.Signals = slices.Compact(d.Signals)
}

// Validate checks the fields a user typed. The secret is checked by the
// caller (it may be kept from the stored destination).
func (d *Destination) Validate() error {
	if d.Endpoint == "" {
		return invalid("endpoint is required (for AWS: s3.<region>.amazonaws.com)")
	}
	host, port, err := net.SplitHostPort(d.Endpoint)
	if err != nil {
		host, port = d.Endpoint, ""
	}
	if host == "" || strings.ContainsAny(host, "/?#@ \\") || len(host) > 253 {
		return invalid("endpoint must be host or host:port, without a path")
	}
	if port != "" {
		if p, err := strconv.Atoi(port); err != nil || p < 1 || p > 65535 {
			return invalid("endpoint port is not valid")
		}
	}
	if len(d.Region) > 64 || strings.IndexFunc(d.Region, func(r rune) bool { return r != '-' && r != '_' && !unicode.IsLetter(r) && !unicode.IsDigit(r) }) >= 0 {
		return invalid("region is not valid")
	}
	if !bucketRe.MatchString(d.Bucket) || strings.Contains(d.Bucket, "..") {
		return invalid("bucket name is not valid (3 to 63 lowercase letters, digits, dots and hyphens)")
	}
	if len(d.Prefix) > 512 {
		return invalid("prefix is too long (512 characters at most)")
	}
	if d.Prefix != "" {
		for seg := range strings.SplitSeq(d.Prefix, "/") {
			if seg == "." || seg == ".." || !prefixSegRe.MatchString(seg) {
				return invalid("prefix %q is not valid: folders of letters, digits and !_.*'()=- separated by /", d.Prefix)
			}
		}
	}
	for _, s := range d.Signals {
		if !slices.Contains(AllSignals, s) {
			return invalid("unknown signal %q (logs, metrics, spans, events)", s)
		}
	}
	if d.AccessKeyID == "" || len(d.AccessKeyID) > 256 {
		return invalid("access key id is required")
	}
	return nil
}

// Wants reports whether the destination receives a signal.
func (d *Destination) Wants(s Signal) bool { return d.Enabled && slices.Contains(d.Signals, s) }

// ErrNotFound means the organization has no destination.
var ErrNotFound = errors.New("dataexport: no destination")
