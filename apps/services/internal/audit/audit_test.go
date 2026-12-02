package audit

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgconn"
)

// fakeDB records every insert.
type fakeDB struct {
	calls [][]any
	err   error
}

func (f *fakeDB) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if f.err != nil {
		return pgconn.CommandTag{}, f.err
	}
	if !strings.Contains(sql, "INSERT INTO audit_events") {
		panic("unexpected sql: " + sql)
	}
	f.calls = append(f.calls, args)
	return pgconn.NewCommandTag("INSERT 0 1"), nil
}

func event() Event {
	return Event{TenantID: "t1", ActorUserID: "8a0c6d3e-0000-4000-8000-000000000001", ActorEmail: "a@example.com",
		ActorKind: KindUser, Action: "api_key.create", TargetType: "api_key", IP: "203.0.113.9", UserAgent: "curl/8"}
}

func TestRedactDropsSecrets(t *testing.T) {
	in := map[string]any{
		"password":        "hunter2",
		"new_password":    "x",
		"token":           "abc",
		"plain":           "oop_live_123",
		"webhook_url":     "https://hooks.slack.com/services/T/B/X",
		"Authorization":   "Bearer abc",
		"salt":            "s",
		"secret_key":      "k",
		"token_id":        "kept-because-id",
		"environment":     "production",
		"note":            "https://example.com/leak",
		"looks_like_key":  "mcp_abcdef",
		"heartbeat_value": "hb_123",
		"count":           3,
		"enabled":         true,
		"nested":          map[string]any{"url": "https://x", "name": "ok", "list": []any{"https://y", "fine", 1}},
		"strings":         []string{"bearer xyz", "plain"},
		"headers":         map[string]string{"cookie": "c", "accept": "json"},
		"struct":          struct{ A string }{"x"},
	}
	out := Redact(in)
	for _, k := range []string{"password", "new_password", "token", "plain", "webhook_url", "Authorization", "salt", "secret_key", "note", "looks_like_key", "heartbeat_value", "struct"} {
		if out[k] != Redacted {
			t.Errorf("%s = %v, want redacted", k, out[k])
		}
	}
	if out["token_id"] != "kept-because-id" || out["environment"] != "production" || out["count"] != 3 || out["enabled"] != true {
		t.Errorf("plain fields changed: %v", out)
	}
	nested := out["nested"].(map[string]any)
	if nested["url"] != Redacted || nested["name"] != "ok" {
		t.Errorf("nested: %v", nested)
	}
	if l := nested["list"].([]any); l[0] != Redacted || l[1] != "fine" || l[2] != 1 {
		t.Errorf("nested list: %v", l)
	}
	if l := out["strings"].([]any); l[0] != Redacted || l[1] != "plain" {
		t.Errorf("strings: %v", l)
	}
	if h := out["headers"].(map[string]any); h["cookie"] != Redacted || h["accept"] != "json" {
		t.Errorf("headers: %v", h)
	}
	if in["password"] != "hunter2" {
		t.Error("Redact changed its input")
	}
	if Redact(nil) != nil {
		t.Error("nil details")
	}
}

func TestWriteRedactsAndBounds(t *testing.T) {
	db := &fakeDB{}
	e := event()
	e.UserAgent = strings.Repeat("é", 400) // multi-byte: never cut in half
	e.Details = map[string]any{"password": "hunter2", "environment": "production"}
	if err := Write(context.Background(), db, e); err != nil {
		t.Fatal(err)
	}
	args := db.calls[0]
	if ua := args[9].(string); len(ua) > maxUserAgent || !utf8.ValidString(ua) {
		t.Errorf("user agent %d bytes, valid %v", len(ua), utf8.ValidString(ua))
	}
	raw := args[10].([]byte)
	if strings.Contains(string(raw), "hunter2") {
		t.Fatalf("secret stored: %s", raw)
	}
	var d map[string]any
	if err := json.Unmarshal(raw, &d); err != nil || d["environment"] != "production" {
		t.Fatalf("details %s: %v", raw, err)
	}
}

func TestWriteEmptyActorAndDetails(t *testing.T) {
	db := &fakeDB{}
	e := event()
	e.ActorUserID, e.ActorKind, e.Details = "", KindSystem, nil
	if err := Write(context.Background(), db, e); err != nil {
		t.Fatal(err)
	}
	if db.calls[0][1] != nil {
		t.Errorf("empty actor must be NULL, got %v", db.calls[0][1])
	}
	if string(db.calls[0][10].([]byte)) != "{}" {
		t.Errorf("empty details: %s", db.calls[0][10])
	}
}

func TestWriteOversizedDetails(t *testing.T) {
	db := &fakeDB{}
	e := event()
	list := make([]any, 0, 200)
	for i := 0; i < 200; i++ {
		list = append(list, strings.Repeat("x", 100))
	}
	e.Details = map[string]any{"names": list}
	if err := Write(context.Background(), db, e); err != nil {
		t.Fatal(err)
	}
	if got := string(db.calls[0][10].([]byte)); got != `{"truncated":true}` {
		t.Errorf("oversized details: %.80s", got)
	}
}

func TestWriteRejectsInvalid(t *testing.T) {
	for name, mut := range map[string]func(*Event){
		"no tenant": func(e *Event) { e.TenantID = "" },
		"no action": func(e *Event) { e.Action = "" },
		"bad kind":  func(e *Event) { e.ActorKind = "robot" },
	} {
		e := event()
		mut(&e)
		if err := Write(context.Background(), &fakeDB{}, e); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestInTxThenFlushWritesOnce(t *testing.T) {
	tx, pool := &fakeDB{}, &fakeDB{}
	ctx := With(context.Background(), event())
	if err := InTx(ctx, tx, "new-id"); err != nil {
		t.Fatal(err)
	}
	if err := InTx(ctx, tx, "other"); err != nil { // a second transaction in the same call
		t.Fatal(err)
	}
	if err := Flush(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if len(tx.calls) != 1 || len(pool.calls) != 0 {
		t.Fatalf("tx %d, pool %d writes", len(tx.calls), len(pool.calls))
	}
	if tx.calls[0][6] != "new-id" {
		t.Errorf("target id filled from the transaction: %v", tx.calls[0][6])
	}
	if ev, written, ok := Pending(ctx); !ok || !written || ev.TargetID != "new-id" {
		t.Errorf("pending: %+v %v %v", ev, written, ok)
	}
}

func TestInTxKeepsKnownTarget(t *testing.T) {
	tx := &fakeDB{}
	e := event()
	e.TargetID = "known"
	if err := InTx(With(context.Background(), e), tx, "ignored"); err != nil {
		t.Fatal(err)
	}
	if tx.calls[0][6] != "known" {
		t.Errorf("target: %v", tx.calls[0][6])
	}
}

func TestFlushWithoutTransaction(t *testing.T) {
	pool := &fakeDB{}
	ctx := With(context.Background(), event())
	if err := Flush(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if err := Flush(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if len(pool.calls) != 1 {
		t.Fatalf("flush wrote %d rows, want 1", len(pool.calls))
	}
}

func TestNoEventInContextIsANoop(t *testing.T) {
	db := &fakeDB{}
	if err := InTx(context.Background(), db, "x"); err != nil {
		t.Fatal(err)
	}
	if err := Flush(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	if len(db.calls) != 0 {
		t.Fatal("wrote without an event")
	}
}

func TestFailedTxWriteIsRetriedByFlush(t *testing.T) {
	// A failed insert inside the transaction fails the change; nothing is
	// marked written, so a caller that retries still records it once.
	ctx := With(context.Background(), event())
	if err := InTx(ctx, &fakeDB{err: errors.New("boom")}, ""); err == nil {
		t.Fatal("want error")
	}
	pool := &fakeDB{}
	if err := Flush(ctx, pool); err != nil || len(pool.calls) != 1 {
		t.Fatalf("flush after failed tx: %v %d", err, len(pool.calls))
	}
}
