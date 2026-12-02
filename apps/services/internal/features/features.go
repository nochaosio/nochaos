// Package features answers which optional product modules are on for an
// account. Flags are evaluated through OpenFeature; the
// provider is flagd, reached over OFREP (flag definitions in
// infra/flags/modules.flagd.json).
//
// Flags only decide what a tenant sees and which API routes answer. They are
// not a security boundary, so evaluation fails open: when flagd is down or a
// flag is missing every module stays on, and an outage never hides the
// product.
package features

import (
	"context"
	"sync"
	"time"

	"github.com/open-feature/go-sdk/openfeature"
	"golang.org/x/sync/singleflight"
)

// Module is an optional part of the product. Core parts (overview, setup,
// environments, API keys, members, privacy, usage) have no flag.
type Module string

const (
	APM            Module = "apm"            // services, service map, traces, errors, Jaeger
	Infrastructure Module = "infrastructure" // hosts and Kubernetes
	Logs           Module = "logs"           // log explorer
	Metrics        Module = "metrics"        // metrics explorer and dashboards
	Events         Module = "events"         // event explorer (ClickHouse)
	Alerts         Module = "alerts"         // alert rules, history, notifications in the UI
	SLO            Module = "slo"            // service level objectives and burn rate (Flink trace-analytics)
	RUM            Module = "rum"            // real user monitoring: Web Vitals, pages, sessions (rum-collector)
	Replay         Module = "replay"         // session replay playback; the plan decides whether recordings are stored
	MCP            Module = "mcp"            // MCP server for AI clients (cmd/mcp) and its read-only tokens; off unless a flag turns it on
	Schema         Module = "schema"         // schema changes: attribute drift and semantic convention checks (Flink schema-drift)
	Synthetics     Module = "synthetics"     // synthetic probes (HTTP, TCP, ICMP, DNS) run by cmd/prober; off unless a flag turns it on
	LLM            Module = "llm"            // AI observability: cost, tokens, latency and agent runs of LLM calls (GenAI spans); off unless a flag turns it on
	Deployments    Module = "deployments"    // deployments: new versions, rollout share and regression verdicts (Flink trace-analytics); off unless a flag turns it on
	Flow           Module = "flow"           // Telemetry Flow: filter, Flink SQL and live output on a board (/flow, proxied to FLOW_URL); off unless a flag turns it on
	// Modules added on 2026-11-20 to close gaps against New Relic, Datadog
	// and Dynatrace (docs/gaps.md). All ship off: a flag rule opens them.
	Templates Module = "templates" // dashboard templates gallery, variables, JSON import and export, TV mode
	Analytics Module = "analytics" // event analytics: funnels, percentage(), filter() and COMPARE WITH in the query language
	Anomalies Module = "anomalies" // automatic anomaly detection on the RED metrics of every service (robust baseline)
	Incidents Module = "incidents" // incident management: severity, status, commander, timeline, linked alerts and services
	Catalog   Module = "catalog"   // service catalog: owner, team, tier, runbook, repository, on-call, scorecard
	Notebooks Module = "notebooks" // investigation notebooks: markdown and live query cells
)

// All lists every module, in the order the portal shows them.
var All = []Module{APM, Infrastructure, Logs, Metrics, Events, Alerts, SLO, RUM, Replay, Schema, Synthetics, LLM, Templates, Analytics, Anomalies, Incidents, Catalog, Notebooks, MCP, Flow, Deployments}

// offByDefault are modules that open a new way into an account's data. They
// fail closed: a missing flag or an unreachable flagd keeps them off, so only
// an explicit rule turns them on.
// Synthetics is one too in another sense: it makes the platform send traffic
// to addresses an account types in, so it is opened account by account.
// LLM is new: it ships off and is opened by the flag, so turning it off again
// is one change in flagd. Flow embeds a shared lab that is not deployed
// everywhere: it stays off until a flag (and a FLOW_URL) turn it on.
// The 2026-11-20 modules are new and ship the same way.
var offByDefault = map[Module]bool{MCP: true, Synthetics: true, LLM: true, Flow: true, Deployments: true,
	Templates: true, Analytics: true, Anomalies: true, Incidents: true, Catalog: true, Notebooks: true}

// Register adds the module of a plugin: its flag is module.<id>, on or off
// by default as its manifest says. Called while the program starts, before
// anything reads All (it is not safe to call later); registering twice is a
// no-op.
func Register(m Module, defaultOn bool) {
	for _, known := range All {
		if known == m {
			return
		}
	}
	All = append(All, m)
	if !defaultOn {
		offByDefault[m] = true
	}
}

// Default is the state of m when no flag says otherwise.
func (m Module) Default() bool { return !offByDefault[m] }

// Key is the flag key of a module in flagd ("module.apm").
func (m Module) Key() string { return "module." + string(m) }

// Subject is who the flags are evaluated for. Tenant is the targeting key, so
// flagd rules can target one account, a plan or every company account.
type Subject struct {
	Tenant string
	Plan   string
	Kind   string // personal or company
	// ReadOnly: a shared read-only user's session.
	ReadOnly bool
	// OptIn lists the modules an operator turned on for this account
	// (admin module-optin). A rule decides what it means, e.g. module.mcp
	// is on when "mcp" is in it.
	OptIn []string
}

func (s Subject) context() openfeature.EvaluationContext {
	optin := make([]any, 0, len(s.OptIn))
	for _, m := range s.OptIn {
		optin = append(optin, m)
	}
	return openfeature.NewEvaluationContext(s.Tenant, map[string]any{
		"plan": s.Plan, "kind": s.Kind, "read_only": s.ReadOnly, "optin": optin,
	})
}

// Set is the evaluated state of every module.
type Set map[Module]bool

// On reports whether m is on; a module missing from the set takes its
// default (on, except the modules that fail closed).
func (s Set) On(m Module) bool {
	on, ok := s[m]
	if !ok {
		return m.Default()
	}
	return on
}

// AllOn is the state used when no flag provider is configured.
func AllOn() Set {
	out := Set{}
	for _, m := range All {
		out[m] = true
	}
	return out
}

// Evaluator is the part of the OpenFeature client this package uses.
type Evaluator interface {
	Boolean(ctx context.Context, flag string, defaultValue bool, evalCtx openfeature.EvaluationContext, options ...openfeature.Option) bool
}

type entry struct {
	set Set
	at  time.Time
}

// Flags evaluates module flags with a short per-tenant cache, so gating every
// API request costs one flagd round trip per tenant and TTL, not one per call.
// A nil *Flags means "no provider": every module is on.
type Flags struct {
	eval Evaluator
	ttl  time.Duration
	now  func() time.Time

	mu    sync.Mutex
	cache map[string]entry
	// group runs one load per tenant at a time (singleflight).
	group singleflight.Group
}

// New wraps an OpenFeature client. A flag change reaches a tenant on its
// first request after ttl (that request still gets the cached set; flagd
// itself reloads its file as soon as it changes).
func New(eval Evaluator, ttl time.Duration) *Flags {
	return &Flags{eval: eval, ttl: ttl, now: time.Now, cache: map[string]entry{}}
}

// Modules evaluates every module for the tenant. subject is called only on a
// cache miss, so callers can load the plan lazily.
func (f *Flags) Modules(ctx context.Context, tenant string, subject func(context.Context) (Subject, error)) Set {
	if f == nil || f.eval == nil {
		return AllOn()
	}
	f.mu.Lock()
	e, ok := f.cache[tenant]
	f.mu.Unlock()
	age := f.now().Sub(e.at)
	switch {
	case ok && age < f.ttl:
		return e.set
	case ok && age < f.ttl*staleFactor:
		// Stale while revalidating: answer from the cache at once and let
		// one background load refresh it.
		f.group.DoChan(tenant, func() (any, error) {
			ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), refreshTimeout)
			defer cancel()
			return f.load(ctx, tenant, subject), nil
		})
		return e.set
	}
	// One load per tenant at a time, whoever asks.
	v, _, _ := f.group.Do(tenant, func() (any, error) { return f.load(ctx, tenant, subject), nil })
	return v.(Set)
}

// staleFactor: an entry older than the TTL but younger than staleFactor
// TTLs is served while a reload runs in the background; an older one is
// reloaded before answering. refreshTimeout bounds a background reload.
const (
	staleFactor    = 4
	refreshTimeout = 5 * time.Second
)

// load evaluates every module flag, in parallel (one OFREP round trip
// each), and caches the result.
func (f *Flags) load(ctx context.Context, tenant string, subject func(context.Context) (Subject, error)) Set {
	sub, err := subject(ctx)
	if err != nil {
		// Without the plan, rules by plan cannot match; the tenant alone still can.
		sub = Subject{Tenant: tenant}
	}
	sub.Tenant = tenant
	evalCtx := sub.context()
	values := make([]bool, len(All))
	var wg sync.WaitGroup
	for i, m := range All {
		wg.Go(func() { values[i] = f.eval.Boolean(ctx, m.Key(), m.Default(), evalCtx) })
	}
	wg.Wait()
	set := make(Set, len(All))
	for i, m := range All {
		set[m] = values[i]
	}
	f.mu.Lock()
	if len(f.cache) > 10000 {
		f.cache = map[string]entry{} // bounded: tenants churn, entries are cheap to rebuild
	}
	f.cache[tenant] = entry{set: set, at: f.now()}
	f.mu.Unlock()
	return set
}
