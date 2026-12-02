// Package audit writes the account audit log (audit_events, docs/audit.md):
// one row per change to an account, with who made it, from where and on
// what. It never stores secrets: Redact runs on every event's details.
//
// A change made inside a transaction carries its event in the context
// (With); the code that owns the transaction calls InTx just before it
// commits, so the change and its row land together or not at all. A change
// made without a transaction is followed by Flush (or Write), which writes
// the row unless a transaction already did.
package audit

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgconn"
)

// Actor kinds.
const (
	KindUser    = "user"    // a signed-in person
	KindAPIKey  = "api_key" // a call made with a key (MCP keys) instead of a session
	KindSystem  = "system"  // the platform itself (payment provider callbacks, jobs)
	KindSupport = "support" // an operator, through the admin command
)

// Retention is how long rows are kept.
const Retention = 400 * 24 * time.Hour

// Limits on stored text, so one request cannot bloat the table.
const (
	maxLabel     = 200
	maxUserAgent = 300
	maxText      = 200
	maxDetails   = 4096
)

// Redacted replaces a value that must never be stored.
const Redacted = "[redacted]"

// Event is one row of the audit log.
type Event struct {
	TenantID    string
	ActorUserID string // empty for system and support actors
	ActorEmail  string // snapshot: the address the actor had at the time
	ActorKind   string
	Action      string // domain.verb, such as api_key.create
	TargetType  string
	TargetID    string
	TargetLabel string
	IP          string
	UserAgent   string
	Details     map[string]any
}

var (
	ErrInvalid = errors.New("audit event needs a tenant, an action and a known actor kind")
)

// Execer is a pool, a connection or a transaction.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func validKind(k string) bool {
	return k == KindUser || k == KindAPIKey || k == KindSystem || k == KindSupport
}

// Write stores e, with its details redacted and its text bounded.
func Write(ctx context.Context, db Execer, e Event) error {
	if e.TenantID == "" || e.Action == "" || !validKind(e.ActorKind) {
		return ErrInvalid
	}
	details, err := encodeDetails(e.Details)
	if err != nil {
		return err
	}
	var actor any
	if e.ActorUserID != "" {
		actor = e.ActorUserID
	}
	_, err = db.Exec(ctx, `INSERT INTO audit_events
		(tenant_id, actor_user_id, actor_email, actor_kind, action, target_type, target_id, target_label, ip, user_agent, details)
		VALUES ($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		e.TenantID, actor, clip(e.ActorEmail, maxText), e.ActorKind, clip(e.Action, 64),
		clip(e.TargetType, 64), clip(e.TargetID, maxText), clip(e.TargetLabel, maxLabel),
		clip(e.IP, 64), clip(e.UserAgent, maxUserAgent), details)
	return err
}

// encodeDetails redacts and serializes the details; an oversized result
// keeps only a marker, never a cut JSON document.
func encodeDetails(d map[string]any) ([]byte, error) {
	if len(d) == 0 {
		return []byte("{}"), nil
	}
	raw, err := json.Marshal(Redact(d))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxDetails {
		return []byte(`{"truncated":true}`), nil
	}
	return raw, nil
}

// clip bounds s to n bytes without cutting a UTF-8 sequence.
func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	s = s[:n]
	for len(s) > 0 && !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}
	return s
}

// sensitiveKeys: a details key containing one of these never keeps its
// value (an "_id" suffix is an identifier, not the secret itself).
var sensitiveKeys = []string{"password", "passwd", "secret", "token", "plain", "salt", "hash",
	"url", "webhook", "authorization", "cookie", "credential", "private", "signature", "api_key", "apikey"}

// secretPrefixes: string values that look like a credential or an address
// to deliver to are dropped wherever they appear.
var secretPrefixes = []string{"http://", "https://", "oop_", "mcp_", "hb_", "bearer ", "basic ", "sk_", "rk_", "whsec_"}

func sensitiveKey(k string) bool {
	k = strings.ToLower(k)
	if k == "id" || strings.HasSuffix(k, "_id") {
		return false
	}
	for _, s := range sensitiveKeys {
		if strings.Contains(k, s) {
			return true
		}
	}
	return false
}

func sensitiveValue(v string) bool {
	l := strings.ToLower(strings.TrimSpace(v))
	for _, p := range secretPrefixes {
		if strings.HasPrefix(l, p) {
			return true
		}
	}
	return false
}

// Redact returns a copy of d without secrets: sensitive keys and values
// that look like credentials or URLs become Redacted, long strings are
// bounded. Nested maps and lists are walked.
func Redact(d map[string]any) map[string]any {
	if d == nil {
		return nil
	}
	out := make(map[string]any, len(d))
	for k, v := range d {
		if sensitiveKey(k) {
			out[k] = Redacted
			continue
		}
		out[k] = redactValue(v)
	}
	return out
}

func redactValue(v any) any {
	switch x := v.(type) {
	case string:
		if sensitiveValue(x) {
			return Redacted
		}
		return clip(x, maxText)
	case map[string]any:
		return Redact(x)
	case map[string]string:
		m := make(map[string]any, len(x))
		for k, s := range x {
			m[k] = s
		}
		return Redact(m)
	case []string:
		l := make([]any, len(x))
		for i, s := range x {
			l[i] = redactValue(s)
		}
		return l
	case []any:
		l := make([]any, len(x))
		for i, e := range x {
			l[i] = redactValue(e)
		}
		return l
	case nil, bool, int, int32, int64, float32, float64, uint, uint32, uint64, time.Time:
		return x
	default:
		// Unknown types (structs) could carry anything: keep only that they were there.
		return Redacted
	}
}

// pending is an event waiting for the change it describes.
type pending struct {
	mu      sync.Mutex
	ev      Event
	written bool
}

type ctxKey struct{}

// With returns ctx carrying e for the transaction that makes the change.
func With(ctx context.Context, e Event) context.Context {
	return context.WithValue(ctx, ctxKey{}, &pending{ev: e})
}

// InTx writes the event ctx carries, if any, inside tx. targetID fills the
// event's target when the change just created it (empty keeps the event's).
// Call it last in the transaction: a rollback after it drops the row with
// the change, and the caller sees the error, so Flush is never reached.
func InTx(ctx context.Context, tx Execer, targetID string) error {
	p, _ := ctx.Value(ctxKey{}).(*pending)
	if p == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.written {
		return nil
	}
	if p.ev.TargetID == "" {
		p.ev.TargetID = targetID
	}
	if err := Write(ctx, tx, p.ev); err != nil {
		return err
	}
	p.written = true
	return nil
}

// Flush writes the event ctx carries unless a transaction already did.
// Call it only after the change succeeded.
func Flush(ctx context.Context, db Execer) error {
	p, _ := ctx.Value(ctxKey{}).(*pending)
	if p == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.written {
		return nil
	}
	if err := Write(ctx, db, p.ev); err != nil {
		return err
	}
	p.written = true
	return nil
}

// Pending reports the event ctx carries and whether it was written (tests).
func Pending(ctx context.Context) (Event, bool, bool) {
	p, _ := ctx.Value(ctxKey{}).(*pending)
	if p == nil {
		return Event{}, false, false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.ev, p.written, true
}
