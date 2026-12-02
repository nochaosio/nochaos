// Package alerts implements in-platform alerting (docs/decisions.md D25): rule
// validation, the state machine and the queries that evaluate a rule
// against the tenant's own backends.
package alerts

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
)

type Kind string

const (
	KindAPM     Kind = "apm"
	KindMetrics Kind = "metrics"
	KindLogs    Kind = "logs"
	KindEvents  Kind = "events"
	KindRUM     Kind = "rum"
	// KindHeartbeat inverts the direction: the tenant's jobs ping
	// /api/heartbeats/<slug>/ping and the rule fires when the silence
	// exceeds the window (plus for_s as grace).
	KindHeartbeat Kind = "heartbeat"
	// KindProbe watches a synthetic probe (docs/synthetics.md): Metric is
	// failures (the current streak of failed checks), uptime (percent of
	// passed checks over the window) or latency_p95 (ms, passed checks).
	KindProbe Kind = "probe"
	// KindLLM watches LLM and agent calls (docs/llm.md), optionally of one
	// service or model: Metric is cost (US dollars over the window, priced
	// with the account's catalog), tokens, calls, error_rate or latency_p95.
	KindLLM Kind = "llm"
	// KindSLO watches the multiwindow burn-rate alerts of an SLO
	// (Reliability, SLOs; internal/api/slo_eval.go): Metric is page (the
	// fast alerts) or ticket (the slow ones). The comparison is fixed: the
	// value is the worst burn over its threshold and the rule fires at 1.
	KindSLO Kind = "slo"
)

// Kinds is every kind of rule. Each belongs to one module, named in that
// module's manifest (plugins/<id>/plugin.yaml, alertKinds).
var Kinds = []Kind{KindAPM, KindMetrics, KindLogs, KindEvents, KindRUM, KindHeartbeat, KindProbe, KindLLM, KindSLO}

// Config holds the kind-specific part of a rule. Only the fields of the
// rule's kind are used; Validate rejects the others being meaningful.
type Config struct {
	// apm
	Service   string `json:"service,omitempty"`
	Operation string `json:"operation,omitempty"`
	Metric    string `json:"metric,omitempty"` // error_rate, latency_p95, latency_p99, throughput, apdex
	// metrics (PromQL) and logs (LogsQL)
	Query string `json:"query,omitempty"`
	// events
	EventType string `json:"event_type,omitempty"`
	Search    string `json:"search,omitempty"`
	// rum: Metric is lcp_p75, inp_p75, cls_p75, fcp_p75, ttfb_p75 (page
	// views) or error_rate, rage_rate (sessions); URL narrows to pages
	// under a prefix.
	URL string `json:"url,omitempty"`
	// heartbeat: the slug in the ping URL, unique per tenant.
	Heartbeat string `json:"heartbeat,omitempty"`
	// probe: the probe's id.
	Probe string `json:"probe,omitempty"`
	// llm: the model (request or response model) to narrow to; Service and
	// Metric are shared with apm.
	Model string `json:"model,omitempty"`
	// slo: the SLO's id; Metric is page or ticket.
	SLO string `json:"slo,omitempty"`
}

type Rule struct {
	ID          string  `json:"id"`
	TenantID    string  `json:"-"`
	Name        string  `json:"name"`
	Kind        Kind    `json:"kind"`
	Config      Config  `json:"config"`
	Op          string  `json:"op"`
	Threshold   float64 `json:"threshold"`
	WindowS     int     `json:"window_s"`
	ForS        int     `json:"for_s"`
	Severity    string  `json:"severity"`
	Environment string  `json:"environment"`
	Enabled     bool    `json:"enabled"`
	// MutedUntil: notifications are held back until then (the rule still evaluates).
	MutedUntil *time.Time `json:"muted_until"`
	// NotifyOn: the states that notify (firing, nodata, error). Nil when
	// submitted = the kind's default (DefaultNotifyOn), stored as NULL so a
	// later change of the default applies; reads always fill it in.
	NotifyOn []string `json:"notify_on"`
	// RenotifyEveryS: while firing, a "still_firing" reminder this often
	// (seconds, 0 = never, else 900 to 604800).
	RenotifyEveryS int `json:"renotify_every_s"`
	// ChannelIDs: the notification channels of the rule. Empty = every
	// channel of the account (the channels' own filters still apply).
	ChannelIDs []string  `json:"channel_ids"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

var (
	apmMetrics   = map[string]bool{"error_rate": true, "latency_p95": true, "latency_p99": true, "throughput": true, "apdex": true}
	probeMetrics = map[string]bool{"failures": true, "uptime": true, "latency_p95": true}
	llmMetrics   = map[string]bool{"cost": true, "tokens": true, "calls": true, "error_rate": true, "latency_p95": true}
	rumMetrics   = map[string]bool{"lcp_p75": true, "inp_p75": true, "cls_p75": true, "fcp_p75": true, "ttfb_p75": true, "error_rate": true, "rage_rate": true}
	severities   = map[string]bool{"critical": true, "warning": true, "info": true}
	ops          = map[string]bool{">": true, ">=": true, "<": true, "<=": true}
	// Service and operation names are printable text without quotes/backslashes.
	safeName = regexp.MustCompile(`^[^"\\\x00-\x1f]{1,200}$`)
	envName  = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	// Heartbeat slugs appear in the ping URL.
	heartbeatSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
)

const (
	MaxQueryLen = 2000
	MinWindow   = 60
	MaxWindow   = 24 * 3600
	MaxFor      = 3600
	// MinRenotify and MaxRenotify bound RenotifyEveryS.
	MinRenotify = 15 * 60
	MaxRenotify = 7 * 24 * 3600
	// MaxRuleChannels bounds ChannelIDs (an account has at most 20 channels).
	MaxRuleChannels = 20
)

// Notification states a rule can opt into (NotifyOn).
const (
	NotifyFiring = "firing"
	NotifyNoData = "nodata"
	NotifyError  = "error"
)

var notifyOrder = []string{NotifyFiring, NotifyNoData, NotifyError}

// DefaultNotifyOn is what a rule without notify_on notifies: firing, plus
// nodata for the kinds where silence is the incident (a service that stops
// serving, a job that stops pinging, a probe that stops running).
func DefaultNotifyOn(k Kind) []string {
	switch k {
	case KindAPM, KindHeartbeat, KindProbe:
		return []string{NotifyFiring, NotifyNoData}
	}
	return []string{NotifyFiring}
}

// Notifies tells whether the rule notifies state s (firing, nodata, error).
func (r *Rule) Notifies(s string) bool {
	set := r.NotifyOn
	if set == nil {
		set = DefaultNotifyOn(r.Kind)
	}
	for _, x := range set {
		if x == s {
			return true
		}
	}
	return false
}

// ValidationError is a user-facing input error (HTTP 400).
type ValidationError struct{ Msg string }

func (e ValidationError) Error() string { return e.Msg }

// Validate checks a rule submitted by a user. It is the only gate between
// user input and the query languages, so it is strict.
func (r *Rule) Validate() error {
	if err := r.validate(); err != nil {
		return ValidationError{Msg: err.Error()}
	}
	return nil
}

func (r *Rule) validate() error {
	if err := r.validateCommon(); err != nil {
		return err
	}
	return r.validateConfig()
}

// validateCommon checks the fields every kind has.
func (r *Rule) validateCommon() error {
	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" || len(r.Name) > 100 {
		return errors.New("name must have 1 to 100 characters")
	}
	if r.Kind == KindHeartbeat {
		// The evaluated value is the silence in seconds and the window is the
		// expected maximum, so the comparison is fixed by construction.
		r.Op, r.Threshold = ">", float64(r.WindowS)
	}
	if r.Kind == KindSLO {
		// The value is the worst burn over its threshold, so the rule fires
		// at 1. The SLO's own windows apply; window_s only has to be valid.
		r.Op, r.Threshold = ">=", 1
		if r.WindowS == 0 {
			r.WindowS = 300
		}
	}
	if !ops[r.Op] {
		return errors.New("op must be one of >, >=, <, <=")
	}
	if math.IsNaN(r.Threshold) || math.IsInf(r.Threshold, 0) {
		return errors.New("threshold must be a finite number")
	}
	if r.WindowS < MinWindow || r.WindowS > MaxWindow {
		return fmt.Errorf("window must be between %d s and %d s", MinWindow, MaxWindow)
	}
	if r.ForS < 0 || r.ForS > MaxFor {
		return fmt.Errorf("for must be between 0 and %d s", MaxFor)
	}
	if !severities[r.Severity] {
		return errors.New("severity must be critical, warning or info")
	}
	if r.Environment != "" && !envName.MatchString(r.Environment) {
		return errors.New("invalid environment")
	}
	return r.validateNotify()
}

// validateNotify checks the notification options and puts them in a
// canonical form (known order, no duplicates).
func (r *Rule) validateNotify() error {
	if r.NotifyOn != nil {
		seen := map[string]bool{}
		for _, s := range r.NotifyOn {
			if s != NotifyFiring && s != NotifyNoData && s != NotifyError {
				return errors.New("notify_on takes firing, nodata and error")
			}
			seen[s] = true
		}
		if len(seen) == 0 {
			return errors.New("notify_on needs at least one of firing, nodata or error (mute or disable the rule to silence it)")
		}
		out := []string{}
		for _, s := range notifyOrder {
			if seen[s] {
				out = append(out, s)
			}
		}
		r.NotifyOn = out
	}
	if r.RenotifyEveryS != 0 && (r.RenotifyEveryS < MinRenotify || r.RenotifyEveryS > MaxRenotify) {
		return errors.New("renotify_every_s must be 0 (never) or between 900 (15 min) and 604800 (7 days)")
	}
	if len(r.ChannelIDs) > MaxRuleChannels {
		return fmt.Errorf("a rule can name at most %d channels", MaxRuleChannels)
	}
	seen := map[string]bool{}
	var ids []string
	for _, id := range r.ChannelIDs {
		id = strings.ToLower(strings.TrimSpace(id))
		if !uuidRe.MatchString(id) {
			return errors.New("channel_ids must be channel ids")
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	r.ChannelIDs = ids
	return nil
}

// validateConfig checks the kind-specific config and clears the fields of
// the other kinds.
func (r *Rule) validateConfig() error {
	c := &r.Config
	var err error
	switch r.Kind {
	case KindAPM:
		err = c.validateAPM()
	case KindMetrics, KindLogs:
		err = c.validateQuery(r.Kind)
	case KindEvents:
		err = c.validateEvents()
	case KindRUM:
		err = c.validateRUM()
	case KindHeartbeat:
		return c.validateHeartbeat()
	case KindProbe:
		return c.validateProbe()
	case KindLLM:
		return c.validateLLM()
	case KindSLO:
		return c.validateSLO()
	default:
		return errors.New("kind must be apm, metrics, logs, events, rum, heartbeat, probe, llm or slo")
	}
	if err != nil {
		return err
	}
	c.Heartbeat, c.Probe, c.Model, c.SLO = "", "", "", ""
	return nil
}

// sloIDRe is the shape of an SLO id (16 hex characters, internal/api).
var sloIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

// ValidSLOID tells whether id can be an SLO id.
func ValidSLOID(id string) bool { return sloIDRe.MatchString(id) }

// validateSLO keeps the SLO id and the metric (page or ticket).
func (c *Config) validateSLO() error {
	if !sloIDRe.MatchString(c.SLO) {
		return errors.New("slo rules need the SLO's id")
	}
	if c.Metric != "page" && c.Metric != "ticket" {
		return errors.New("slo metric must be page or ticket")
	}
	c.Service, c.Operation, c.Query, c.EventType, c.Search, c.URL, c.Heartbeat, c.Probe, c.Model = "", "", "", "", "", "", "", "", ""
	return nil
}

// validateLLM keeps the optional service and model and the metric.
func (c *Config) validateLLM() error {
	if c.Service != "" && !safeName.MatchString(c.Service) {
		return errors.New("invalid service name")
	}
	if c.Model != "" && !safeName.MatchString(c.Model) {
		return errors.New("invalid model name")
	}
	if !llmMetrics[c.Metric] {
		return errors.New("llm metric must be cost, tokens, calls, error_rate or latency_p95")
	}
	c.Operation, c.Query, c.EventType, c.Search, c.URL, c.Heartbeat, c.Probe, c.SLO = "", "", "", "", "", "", "", ""
	return nil
}

// validateProbe keeps the probe id and the metric.
func (c *Config) validateProbe() error {
	if !uuidRe.MatchString(c.Probe) {
		return errors.New("probe rules need the probe's id")
	}
	if !probeMetrics[c.Metric] {
		return errors.New("probe metric must be failures, uptime or latency_p95")
	}
	c.Service, c.Operation, c.Query, c.EventType, c.Search, c.URL, c.Heartbeat, c.Model, c.SLO = "", "", "", "", "", "", "", "", ""
	return nil
}

func (c *Config) validateAPM() error {
	if !safeName.MatchString(c.Service) {
		return errors.New("apm rules need a service name")
	}
	if c.Operation != "" && !safeName.MatchString(c.Operation) {
		return errors.New("invalid operation name")
	}
	if !apmMetrics[c.Metric] {
		return errors.New("apm metric must be error_rate, latency_p95, latency_p99, throughput or apdex")
	}
	c.Query, c.EventType, c.Search, c.URL = "", "", "", ""
	return nil
}

// validateQuery checks a PromQL (metrics) or LogsQL (logs) query.
func (c *Config) validateQuery(kind Kind) error {
	c.Query = strings.TrimSpace(c.Query)
	if c.Query == "" || len(c.Query) > MaxQueryLen {
		return fmt.Errorf("query must have 1 to %d characters", MaxQueryLen)
	}
	if strings.ContainsFunc(c.Query, func(r rune) bool { return r < 0x20 && r != '\n' && r != '\t' }) {
		return errors.New("query contains control characters")
	}
	if kind == KindLogs && strings.Contains(c.Query, "|") {
		return errors.New("log alert queries are LogsQL filters: pipes are not allowed")
	}
	c.Service, c.Operation, c.Metric, c.EventType, c.Search, c.URL = "", "", "", "", "", ""
	return nil
}

func (c *Config) validateEvents() error {
	if len(c.EventType) > 128 || len(c.Search) > 200 {
		return errors.New("event type or search text too long")
	}
	c.Service, c.Operation, c.Metric, c.Query, c.URL = "", "", "", "", ""
	return nil
}

func (c *Config) validateRUM() error {
	if !rumMetrics[c.Metric] {
		return errors.New("rum metric must be lcp_p75, inp_p75, cls_p75, fcp_p75, ttfb_p75, error_rate or rage_rate")
	}
	c.URL = strings.TrimSpace(c.URL)
	if len(c.URL) > 512 || strings.ContainsAny(c.URL, "%_\\") {
		return errors.New("url must be a plain prefix up to 512 characters")
	}
	if c.URL != "" && (c.Metric == "error_rate" || c.Metric == "rage_rate") {
		return errors.New("session rates cannot be narrowed by url: use a vital for a page")
	}
	c.Service, c.Operation, c.Query, c.EventType, c.Search = "", "", "", "", ""
	return nil
}

// validateHeartbeat keeps only the slug; heartbeat is the one kind that
// keeps Config.Heartbeat.
func (c *Config) validateHeartbeat() error {
	if !heartbeatSlug.MatchString(c.Heartbeat) {
		return errors.New("heartbeat slug must be 1 to 64 lowercase letters, digits, - or _")
	}
	c.Service, c.Operation, c.Metric, c.Query, c.EventType, c.Search, c.URL, c.Probe, c.Model, c.SLO = "", "", "", "", "", "", "", "", "", ""
	return nil
}

// Breached applies the rule's comparison.
func (r *Rule) Breached(v float64) bool {
	switch r.Op {
	case ">":
		return v > r.Threshold
	case ">=":
		return v >= r.Threshold
	case "<":
		return v < r.Threshold
	case "<=":
		return v <= r.Threshold
	}
	return false
}

func (c Config) JSON() []byte {
	b, _ := json.Marshal(c)
	return b
}
