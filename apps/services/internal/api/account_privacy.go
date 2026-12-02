package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

// Data controls for LGPD (docs/decisions.md D26): the policy lives in PostgreSQL and
// is mirrored to Redis for tenant-router, which applies it at ingestion.

const maxTestText = 10_000

func (s *Server) loadPolicy(ctx context.Context, tenantID string) (privacy.Policy, bool, error) {
	var raw []byte
	err := s.store.DB.QueryRow(ctx, `SELECT policy FROM privacy_policies WHERE tenant_id=$1`, tenantID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return privacy.Policy{}, false, nil
	}
	if err != nil {
		return privacy.Policy{}, false, err
	}
	var p privacy.Policy
	if err := json.Unmarshal(raw, &p); err != nil {
		return privacy.Policy{}, false, err
	}
	return p, true, nil
}

// withDefaults lists every built-in detector, so the portal can show them
// all; the tenant's own settings win.
func withDefaults(p privacy.Policy) privacy.Policy {
	have := map[string]bool{}
	for _, r := range p.Rules {
		have[r.Name] = true
	}
	for _, d := range privacy.Defaults() {
		if !have[d.Name] {
			p.Rules = append(p.Rules, d)
		}
	}
	if p.DropKeys == nil {
		p.DropKeys = []string{}
	}
	return p
}

func (s *Server) privacyGet(w http.ResponseWriter, r *http.Request, sess Session) {
	p, _, err := s.loadPolicy(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	p = withDefaults(p)
	p.Salt = ""
	writeJSON(w, http.StatusOK, p)
}

func decodePolicy(r *http.Request) (privacy.Policy, error) {
	var p privacy.Policy
	if err := readJSON(r, &p); err != nil {
		return p, privacy.ValidationError{Msg: "invalid JSON body"}
	}
	p.Salt = "" // never chosen by the user
	return p, p.Validate()
}

func (s *Server) privacyPut(w http.ResponseWriter, r *http.Request, sess Session) {
	p, err := decodePolicy(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	old, _, err := s.loadPolicy(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	p.Salt = old.Salt
	if p.Salt == "" {
		p.Salt = randomHex(32)
	}
	raw, _ := json.Marshal(p)
	ev := s.auditEvent(r, sess, "privacy.policy_update", auditTarget{Type: "privacy_policy", ID: sess.TenantID}, policyDiff(old, p))
	if err := pgx.BeginFunc(r.Context(), s.store.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `INSERT INTO privacy_policies (tenant_id, policy) VALUES ($1,$2)
		ON CONFLICT (tenant_id) DO UPDATE SET policy=$2, updated_at=now()`, sess.TenantID, raw); err != nil {
			return err
		}
		return audit.Write(r.Context(), tx, ev)
	}); err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.mirrorPolicy(r.Context(), sess.TenantID, p); err != nil {
		// PostgreSQL is the source of truth; the reconcile loop retries the mirror.
		s.log.Warn("mirror privacy policy", "tenant", sess.TenantID, "err", err)
	}
	s.log.Info("privacy policy updated", "tenant", sess.TenantID, "rules", len(p.Rules), "drop_keys", len(p.DropKeys))
	p.Salt = ""
	writeJSON(w, http.StatusOK, withDefaults(p))
}

func (s *Server) mirrorPolicy(ctx context.Context, tenantID string, p privacy.Policy) error {
	var err error
	if p.Empty() {
		err = s.rdb.Del(ctx, keys.TenantPrivacy(tenantID)).Err()
	} else {
		raw, _ := json.Marshal(p)
		err = s.rdb.Set(ctx, keys.TenantPrivacy(tenantID), raw, 0).Err()
	}
	if err != nil {
		return err
	}
	return s.rdb.Publish(ctx, keys.ChanPrivacyChanged, tenantID).Err()
}

// reconcilePrivacy rebuilds the Redis mirror (e.g. after Redis lost data).
func (s *Server) reconcilePrivacy(ctx context.Context) error {
	rows, err := s.store.DB.Query(ctx, `SELECT tenant_id, policy FROM privacy_policies`)
	if err != nil {
		return err
	}
	type item struct {
		tenant string
		p      privacy.Policy
	}
	var items []item
	for rows.Next() {
		var it item
		var raw []byte
		if err := rows.Scan(&it.tenant, &raw); err != nil {
			rows.Close()
			return err
		}
		if json.Unmarshal(raw, &it.p) == nil {
			items = append(items, it)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, it := range items {
		want := ""
		if !it.p.Empty() {
			b, _ := json.Marshal(it.p)
			want = string(b)
		}
		have, _ := s.rdb.Get(ctx, keys.TenantPrivacy(it.tenant)).Result()
		if have != want {
			if err := s.mirrorPolicy(ctx, it.tenant, it.p); err != nil {
				return err
			}
		}
	}
	return nil
}

type privacyTestReq struct {
	Policy privacy.Policy `json:"policy"`
	Text   string         `json:"text"`
}

// privacyTest shows what a (possibly unsaved) policy does to a sample text.
func (s *Server) privacyTest(w http.ResponseWriter, r *http.Request, sess Session) {
	var req privacyTestReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if len(req.Text) > maxTestText || !utf8.ValidString(req.Text) {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("text must be valid UTF-8 up to %d bytes", maxTestText))
		return
	}
	req.Policy.Salt = ""
	if err := req.Policy.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, _, err := s.loadPolicy(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	req.Policy.Salt = saved.Salt
	m, err := privacy.Compile(req.Policy)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	out, changed := m.String(req.Text)
	writeJSON(w, http.StatusOK, map[string]any{"text": out, "changed": changed})
}

type erasureReq struct {
	Value string `json:"value"`
}

type erasure struct {
	ID          int64     `json:"id"`
	Signals     []string  `json:"signals"`
	Status      string    `json:"status"`
	Detail      string    `json:"detail"`
	RequestedAt time.Time `json:"requested_at"`
}

// privacyErase deletes the events that contain a value (a data subject's
// e-mail, document number...). Logs, traces and metrics cannot be deleted
// selectively (D26): masking at ingestion and retention cover them.
func (s *Server) privacyErase(w http.ResponseWriter, r *http.Request, sess Session) {
	var req erasureReq
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	v := strings.TrimSpace(req.Value)
	if utf8.RuneCountInString(v) < 5 || len(v) > 200 || !utf8.ValidString(v) {
		// A short value would match (and delete) far too much.
		writeError(w, http.StatusBadRequest, "the value must have 5 to 200 characters")
		return
	}
	sum := sha256.Sum256([]byte(sess.TenantID + "\x00" + v))
	status, detail := "submitted", "events deletion scheduled in ClickHouse"
	if err := s.eraseEvents(r.Context(), sess.TenantID, v); err != nil {
		status, detail = "failed", err.Error()
	}
	// Sessions identified with the value (user id or e-mail) go too, with
	// their recordings: a session is personal data of its user.
	if n, err := s.rumErase(r.Context(), sess.TenantID, v); err != nil {
		status, detail = "failed", detail+"; sessions: "+err.Error()
	} else {
		detail += fmt.Sprintf("; %d session(s) and their recordings deleted", n)
	}
	var e erasure
	err := s.store.DB.QueryRow(r.Context(), `INSERT INTO erasure_requests (tenant_id, value_hash, signals, status, detail)
		VALUES ($1,$2,$3,$4,$5) RETURNING id, signals, status, detail, requested_at`,
		sess.TenantID, hex.EncodeToString(sum[:]), []string{"events", "sessions"}, status, detail).
		Scan(&e.ID, &e.Signals, &e.Status, &e.Detail, &e.RequestedAt)
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.log.Info("erasure request", "tenant", sess.TenantID, "id", e.ID, "status", status)
	// Never the value itself: it is the personal data being erased.
	s.audit(r, sess, "privacy.erasure_request", auditTarget{Type: "erasure_request", ID: fmt.Sprint(e.ID)},
		map[string]any{"status": status, "signals": e.Signals})
	code := http.StatusAccepted
	if status == "failed" {
		code = http.StatusBadGateway
	}
	writeJSON(w, code, e)
}

func (s *Server) eraseEvents(ctx context.Context, tenantID, value string) error {
	q := url.Values{"param_v": {value}, "max_execution_time": {"30"}}
	sql := `ALTER TABLE oop.events DELETE WHERE positionCaseInsensitive(toJSONString(body), {v:String}) > 0`
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.backendURL(backends.Events.Name, tenantID)+"/?"+q.Encode(), strings.NewReader(sql))
	if err != nil {
		return err
	}
	req.Header.Set("X-ClickHouse-User", "eraser")
	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("events database unreachable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		s.log.Warn("erase events", "tenant", tenantID, "status", resp.StatusCode, "msg", string(msg))
		return fmt.Errorf("events database rejected the deletion (%d)", resp.StatusCode)
	}
	return nil
}

func (s *Server) privacyErasures(w http.ResponseWriter, r *http.Request, sess Session) {
	rows, err := s.store.DB.Query(r.Context(), `SELECT id, signals, status, detail, requested_at FROM erasure_requests
		WHERE tenant_id=$1 ORDER BY requested_at DESC LIMIT 100`, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []erasure{}
	for rows.Next() {
		var e erasure
		if err := rows.Scan(&e.ID, &e.Signals, &e.Status, &e.Detail, &e.RequestedAt); err != nil {
			s.internalError(w, err)
			return
		}
		out = append(out, e)
	}
	writeJSON(w, http.StatusOK, out)
}

// policyDiff summarizes a policy change for the audit log by rule name and
// drop key; never the salt.
func policyDiff(old, cur privacy.Policy) map[string]any {
	before := map[string]privacy.Rule{}
	for _, r := range old.Rules {
		before[r.Name] = r
	}
	added, changed, removed := []string{}, []string{}, []string{}
	seen := map[string]bool{}
	for _, r := range cur.Rules {
		seen[r.Name] = true
		prev, ok := before[r.Name]
		switch {
		case !ok:
			added = append(added, r.Name)
		case prev != r:
			changed = append(changed, r.Name)
		}
	}
	for _, r := range old.Rules {
		if !seen[r.Name] {
			removed = append(removed, r.Name)
		}
	}
	oldKeys := map[string]bool{}
	for _, k := range old.DropKeys {
		oldKeys[k] = true
	}
	keysAdded, keysRemoved := []string{}, []string{}
	curKeys := map[string]bool{}
	for _, k := range cur.DropKeys {
		curKeys[k] = true
		if !oldKeys[k] {
			keysAdded = append(keysAdded, k)
		}
	}
	for _, k := range old.DropKeys {
		if !curKeys[k] {
			keysRemoved = append(keysRemoved, k)
		}
	}
	return map[string]any{
		"rules_added": added, "rules_changed": changed, "rules_removed": removed,
		"drop_keys_added": keysAdded, "drop_keys_removed": keysRemoved,
		"rules": len(cur.Rules), "drop_keys": len(cur.DropKeys),
	}
}
