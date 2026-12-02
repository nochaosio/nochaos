// Package signals is the shared vocabulary of the platform: the kinds of
// telemetry, the ingestion paths that carry them, environment names and the
// account kinds, statuses and ids. Both editions use it; it holds no limit
// (those come from edition.Limits).
//
// This package is public on purpose (other editions import it) and must not
// import anything under internal/.
package signals

import (
	"fmt"
	"regexp"
	"strings"
	"sync/atomic"
)

// Signal is a kind of telemetry. The values match the ingestion paths, the
// Redis and PostgreSQL keys and the JSON the portal reads.
type Signal string

const (
	Metrics Signal = "metrics"
	Traces  Signal = "traces"
	Logs    Signal = "logs"
	Events  Signal = "events"
	// Sessions is real user monitoring: session recordings (rrweb chunks in
	// object storage) and the index behind the Web Vitals and session views.
	Sessions Signal = "sessions"
)

// All lists every signal, in the order the portal shows them.
var All = []Signal{Metrics, Traces, Logs, Events, Sessions}

// RUMPathPrefix is where the browser SDK talks to the rum-collector on the
// ingest host. Everything under it is authenticated by authz like OTLP.
const RUMPathPrefix = "/v1/rum/"

// FromPath maps an OTLP (gRPC or HTTP), events or RUM path to its signal.
func FromPath(path string) (Signal, bool) {
	switch path {
	case "/v1/traces", "/opentelemetry.proto.collector.trace.v1.TraceService/Export":
		return Traces, true
	case "/v1/metrics", "/opentelemetry.proto.collector.metrics.v1.MetricsService/Export":
		return Metrics, true
	case "/v1/logs", "/opentelemetry.proto.collector.logs.v1.LogsService/Export":
		return Logs, true
	case "/v1/events":
		return Events, true
	}
	// The RUM collector owns a prefix: events, close, identify and health.
	if strings.HasPrefix(path, RUMPathPrefix) {
		return Sessions, true
	}
	return "", false
}

// DefaultEnvironment is created with every organization.
const DefaultEnvironment = "production"

// SyntheticEnvironment is created with the community organization too: where
// demo and test data go (fake data picks it by default), apart from
// production.
const SyntheticEnvironment = "synthetic"

var envRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)

// ValidEnvironment checks an environment name (also used as a label value):
// a lowercase letter, then 1 to 31 lowercase letters, digits or dashes.
func ValidEnvironment(name string) bool { return envRe.MatchString(name) }

// Kind describes an organization and preserves its storage topology.
type Kind string

const (
	Personal Kind = "personal"
	Company  Kind = "company"
)

// ValidKind reports whether k is a known account kind.
func ValidKind(k Kind) bool { return k == Personal || k == Company }

// The status of an account (tenants.status). The platform moves accounts
// through pending, provisioning, active and deleted; another edition may use
// the others (grace keeps ingesting, expired and suspended refuse it).
const (
	// StatusPending: signed up, e-mail not verified yet; nothing is provisioned.
	StatusPending      = "pending"
	StatusProvisioning = "provisioning"
	StatusActive       = "active"
	StatusGrace        = "grace"
	// StatusExpired: data readable, ingestion refused.
	StatusExpired   = "expired"
	StatusSuspended = "suspended"
	StatusDeleted   = "deleted"
)

var tenantRe = regexp.MustCompile(`^[a-z][a-z0-9]{7}$`)

// ValidTenantID checks the format of an account id (8 characters of
// [a-z0-9] starting with a letter) before it is used in resource names or URLs.
func ValidTenantID(id string) bool { return tenantRe.MatchString(id) }

// AccountClass is a class of accounts an edition sets apart and creates
// itself (extension.NewAccount.Class). The community edition has none (the
// zero value). For the accounts of the class:
//
//   - their ids start with Prefix, which the ids the platform generates for
//     other accounts never do;
//   - ingestion stops at the account deadline
//     (extension.Host.SetTenantDeadline), and an account without one is
//     refused (fail closed);
//   - authz admits each request through the edition's ClassAdmission, with
//     the decoded body size, instead of its Admission; session recordings
//     are refused and the browser monitoring modules hidden;
//   - Path, when set, is an ingestion path segment their clients may put
//     before the OTLP path ("/x/v1/traces"); authz strips it;
//   - Namespace, when set, prefixes the Kubernetes namespace of their own
//     stores instead of "t-" (an edition with stores per account).
type AccountClass struct {
	Prefix    string
	Path      string
	Namespace string
}

var (
	classPrefixRe = regexp.MustCompile(`^[a-z][a-z0-9]{0,6}$`)
	classPathRe   = regexp.MustCompile(`^/[a-z][a-z0-9-]{0,31}$`)
	classNSRe     = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}-$`)
)

// Validate checks the class: the zero value, or a Prefix of 1 to 7
// lowercase letters and digits starting with a letter, with an optional
// Path ("/x") and Namespace prefix ("x-").
func (c AccountClass) Validate() error {
	if c == (AccountClass{}) {
		return nil
	}
	if !classPrefixRe.MatchString(c.Prefix) {
		return fmt.Errorf("account class prefix %q: 1 to 7 lowercase letters or digits, starting with a letter", c.Prefix)
	}
	if c.Path != "" && !classPathRe.MatchString(c.Path) {
		return fmt.Errorf("account class path %q: one segment such as /x", c.Path)
	}
	if c.Namespace != "" && !classNSRe.MatchString(c.Namespace) {
		return fmt.Errorf("account class namespace %q: a lowercase prefix ending with a dash", c.Namespace)
	}
	return nil
}

// Has reports whether the account id belongs to the class.
func (c AccountClass) Has(id string) bool { return c.Prefix != "" && strings.HasPrefix(id, c.Prefix) }

var class atomic.Pointer[AccountClass]

// SetClass makes c the account class of this process. The bootstrap does it
// before serving, from the edition's extensions.
func SetClass(c AccountClass) { class.Store(&c) }

// Class is the account class of this process (the zero value: none).
func Class() AccountClass {
	if c := class.Load(); c != nil {
		return *c
	}
	return AccountClass{}
}

// InClass reports whether the account id belongs to this process's class.
func InClass(id string) bool { return Class().Has(id) }

// Namespace is the Kubernetes namespace of an account's own stores, for an
// edition that runs stores per account: t-<id>, or the class's own prefix.
func Namespace(id string) string {
	if c := Class(); c.Has(id) && c.Namespace != "" {
		return c.Namespace + id
	}
	return "t-" + id
}
