package store

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
)

// AuditEvent is one row of the account audit log as the API returns it.
type AuditEvent struct {
	ID          int64           `json:"id"`
	At          time.Time       `json:"at"`
	ActorUserID string          `json:"actor_user_id"`
	ActorEmail  string          `json:"actor_email"`
	ActorKind   string          `json:"actor_kind"`
	Action      string          `json:"action"`
	TargetType  string          `json:"target_type"`
	TargetID    string          `json:"target_id"`
	TargetLabel string          `json:"target_label"`
	IP          string          `json:"ip"`
	UserAgent   string          `json:"user_agent"`
	Details     json.RawMessage `json:"details"`
}

// AuditFilter selects rows of one account, newest first.
type AuditFilter struct {
	From, To time.Time // zero = open
	// Actor matches part of the actor's email, the actor kind or the user id.
	Actor string
	// Action matches one action (api_key.create) or a domain (api_key).
	Action string
	Cursor string // from the previous page's next_cursor
	Limit  int
}

// MaxAuditPage is the largest page the API serves.
const MaxAuditPage = 200

var ErrBadCursor = errors.New("invalid cursor")

// encodeAuditCursor points after the row (at, id) in newest-first order.
func encodeAuditCursor(at time.Time, id int64) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(at.UnixMicro(), 10) + ":" + strconv.FormatInt(id, 10)))
}

func decodeAuditCursor(c string) (time.Time, int64, error) {
	raw, err := base64.RawURLEncoding.DecodeString(c)
	if err != nil {
		return time.Time{}, 0, ErrBadCursor
	}
	a, b, ok := strings.Cut(string(raw), ":")
	if !ok {
		return time.Time{}, 0, ErrBadCursor
	}
	us, err1 := strconv.ParseInt(a, 10, 64)
	id, err2 := strconv.ParseInt(b, 10, 64)
	if err1 != nil || err2 != nil {
		return time.Time{}, 0, ErrBadCursor
	}
	return time.UnixMicro(us), id, nil
}

// AuditEvents returns one page of the account's audit log and the cursor
// of the next page ("" when this is the last one).
func (s *Store) AuditEvents(ctx context.Context, tenantID string, f AuditFilter) ([]AuditEvent, string, error) {
	if f.Limit <= 0 || f.Limit > MaxAuditPage {
		f.Limit = MaxAuditPage
	}
	args := []any{tenantID}
	where := []string{"tenant_id=$1"}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, strings.ReplaceAll(cond, "?", "$"+strconv.Itoa(len(args))))
	}
	if !f.From.IsZero() {
		add("at >= ?", f.From)
	}
	if !f.To.IsZero() {
		add("at < ?", f.To)
	}
	if a := strings.TrimSpace(f.Actor); a != "" {
		args = append(args, likeEscape(a), strings.ToLower(a))
		n := strconv.Itoa(len(args) - 1)
		m := strconv.Itoa(len(args))
		where = append(where, "(actor_email ILIKE '%' || $"+n+"::text || '%' OR actor_kind = $"+m+"::text OR actor_user_id::text = $"+m+"::text)")
	}
	if a := strings.TrimSpace(f.Action); a != "" {
		args = append(args, a, likeEscape(a))
		n := strconv.Itoa(len(args) - 1)
		m := strconv.Itoa(len(args))
		where = append(where, "(action = $"+n+"::text OR action LIKE $"+m+"::text || '.%')")
	}
	if f.Cursor != "" {
		at, id, err := decodeAuditCursor(f.Cursor)
		if err != nil {
			return nil, "", err
		}
		args = append(args, at, id)
		n := len(args)
		where = append(where, "(at, id) < ($"+strconv.Itoa(n-1)+", $"+strconv.Itoa(n)+")")
	}
	args = append(args, f.Limit+1)
	q := `SELECT id, at, coalesce(actor_user_id::text,''), actor_email, actor_kind, action, target_type, target_id, target_label, ip, user_agent, details
		FROM audit_events WHERE ` + strings.Join(where, " AND ") + ` ORDER BY at DESC, id DESC LIMIT $` + strconv.Itoa(len(args))
	rows, err := s.DB.Query(ctx, q, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	out := []AuditEvent{}
	for rows.Next() {
		var e AuditEvent
		if err := rows.Scan(&e.ID, &e.At, &e.ActorUserID, &e.ActorEmail, &e.ActorKind, &e.Action, &e.TargetType, &e.TargetID, &e.TargetLabel, &e.IP, &e.UserAgent, &e.Details); err != nil {
			return nil, "", err
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	next := ""
	if len(out) > f.Limit {
		out = out[:f.Limit]
		last := out[len(out)-1]
		next = encodeAuditCursor(last.At, last.ID)
	}
	return out, next, nil
}

// likeEscape makes s match literally inside an ILIKE pattern.
func likeEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// WriteAudit stores one audit event right after a change made without a
// transaction (see package audit for the transactional path).
func (s *Store) WriteAudit(ctx context.Context, e audit.Event) error {
	return audit.Write(ctx, s.DB, e)
}

// PruneAudit deletes audit rows older than audit.Retention.
func (s *Store) PruneAudit(ctx context.Context) (int64, error) {
	return db.DeleteBefore(ctx, s.DB, "audit_events", "at", "", time.Now().Add(-audit.Retention), pruneBatch, pruneMaxBatches)
}
