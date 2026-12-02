// Package keys centralizes Redis key and channel names. They are the
// contract between the API, authz and the Flink jobs.
package keys

import "fmt"

const (
	// ChanTokenRevoked carries the hash of a revoked token.
	ChanTokenRevoked = "oop:token.revoked"
	// ChanTenantChanged carries the id of a tenant whose status or plan changed.
	ChanTenantChanged = "oop:tenant.changed"
)

// Token is a hash {tenant, env} per active token.
func Token(hash string) string { return "oop:token:" + hash }

// TokenRevoked is a tombstone left by a revocation, so a Reconcile pass that
// read PostgreSQL before it does not write the key back (#102).
func TokenRevoked(hash string) string { return "oop:token-revoked:" + hash }

// TenantStatus holds the tenant status (provisioning, active, grace, suspended, deleted).
func TenantStatus(tenant string) string { return "oop:tenant:" + tenant + ":status" }

// TenantPlan holds the current plan id (read by authz for rate limiting).
func TenantPlan(tenant string) string { return "oop:tenant:" + tenant + ":plan" }

// TenantEvents is "1" when the tenant enabled events (and has a ClickHouse).
func TenantEvents(tenant string) string { return "oop:tenant:" + tenant + ":events" }

// TenantWrittenAt is the Redis time (ms) of the last status, plan or events
// change written by the API. Reconcile never overwrites a newer change.
func TenantWrittenAt(tenant string) string { return "oop:tenant:" + tenant + ":written_at" }

// Quota is written by an edition's stream job: absent = allowed; value = block reason.
func Quota(tenant, signal string) string { return fmt.Sprintf("oop:quota:%s:%s", tenant, signal) }

// Live is a hash of real-time counters written by usage-aggregator:
// fields "<signal>:bps" (bytes/s), "<signal>:ips" (items/s), "<signal>:month" (bytes this month).
func Live(tenant string) string { return "oop:live:" + tenant }

// Storage is a hash {<signal>: bytes on disk} written by usage-reporter
// (another edition; public as extension.StorageKey).
func Storage(tenant string) string { return "oop:storage:" + tenant }

// Insights is a hash with the telemetry-insights snapshot shown on the home page.
func Insights(tenant string) string { return "oop:insights:" + tenant }

// Session holds {user, tenant} for a portal session.
func Session(id string) string { return "oop:session:" + id }

// TenantPrivacy holds the tenant's data-control policy (JSON, docs/decisions.md D26),
// read by tenant-router. Absent means no masking.
func TenantPrivacy(tenant string) string { return "oop:tenant:" + tenant + ":privacy" }

// ChanPrivacyChanged carries the id of a tenant whose policy changed.
const ChanPrivacyChanged = "oop:privacy.changed"

// UserSessions is the set of a user's session ids (revoked together on a
// password reset).
func UserSessions(user string) string { return "oop:usersessions:" + user }

// MFAToken is the pending second step of a sign-in {user, login}, keyed by
// the SHA-256 of the mfa_token handed to the client; short-lived, single use.
func MFAToken(hash string) string { return "oop:mfa:" + hash }

// RUMSessionStorage is the bytes of session recordings a tenant holds; the
// API refreshes it from PostgreSQL and the collector reads it to stop
// accepting chunks past the plan (quota "storage" on the sessions signal).
func RUMSessionStorage(tenant string) string { return "oop:rum:storage:" + tenant }

// RateLimit is a fixed-window counter for name/subject (login, signup...).
func RateLimit(name, subject string) string { return "oop:rl:" + name + ":" + subject }

// TenantDeadline is an account's deadline in Unix milliseconds
// (extension.Host.SetTenantDeadline). For the accounts of the account class
// a missing deadline fails closed.
func TenantDeadline(tenant string) string { return "oop:tenant:" + tenant + ":deadline" }

// AuthzPeers is a sorted set of live authz replicas (member: pod name, score:
// last heartbeat in unix seconds); the plan rate limit is split across them.
func AuthzPeers() string { return "oop:authz:peers" }

// FakeData is a tenant's fake data run (hash: rate, env, until, token,
// token_id, by), expiring when the run ends (api/fakedata.go).
func FakeData(tenant string) string { return "oop:fakedata:" + tenant }

// FakeDataToken is the id of the API key a fake data run sends with. It does
// not expire: whoever sees it without a run revokes the key.
func FakeDataToken(tenant string) string { return "oop:fakedata-token:" + tenant }

// FakeDataLock is held by the one API replica that runs a tenant's fake data.
func FakeDataLock(tenant string) string { return "oop:fakedata-lock:" + tenant }
