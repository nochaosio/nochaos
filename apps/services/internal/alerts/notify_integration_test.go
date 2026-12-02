//go:build integration

package alerts

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// A firing transition reaches the channels that take its severity, once; the
// way back to ok sends "resolved"; a 5xx is retried later and a 404 gives up
// and shows on the channel.
func TestNotificationsFlow(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	n := "n" + ids.TenantID()
	_, tenant, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
	if err != nil {
		t.Fatal(err)
	}
	// The worker claims every tenant's rows: leave none behind for a later run.
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM notification_outbox WHERE tenant_id=$1`, tenant.ID)
	}()

	var mu sync.Mutex
	var got []map[string]any
	status := http.StatusNoContent
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var m map[string]any
		_ = json.Unmarshal(b, &m)
		mu.Lock()
		got = append(got, m)
		code := status
		mu.Unlock()
		w.WriteHeader(code)
	}))
	defer srv.Close()

	cipher, _ := notify.NewCipher("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	ns := &notify.Store{DB: pool, Cipher: cipher}
	all := notify.Channel{Kind: notify.Discord, Name: "team", MinSeverity: "info", Enabled: true}
	if err := ns.Create(ctx, tenant.ID, &all, srv.URL); err != nil {
		t.Fatal(err)
	}
	pager := notify.Channel{Kind: notify.Slack, Name: "pager", MinSeverity: "critical", Enabled: true}
	if err := ns.Create(ctx, tenant.ID, &pager, srv.URL); err != nil {
		t.Fatal(err)
	}
	off := notify.Channel{Kind: notify.Slack, Name: "off", MinSeverity: "info", Enabled: false}
	if err := ns.Create(ctx, tenant.ID, &off, srv.URL); err != nil {
		t.Fatal(err)
	}
	if err := ns.Create(ctx, tenant.ID, &notify.Channel{Kind: notify.Slack, Name: "team", MinSeverity: "info"}, srv.URL); !errors.Is(err, notify.ErrDuplicate) {
		t.Fatalf("duplicate name: %v", err)
	}

	as := &Store{DB: pool}
	r := base()
	r.TenantID, r.Enabled, r.Severity = tenant.ID, true, "warning"
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	w := &notify.Worker{Store: ns, PublicURL: "https://nochaos.io", Log: slog.New(slog.DiscardHandler)}
	outbox := func() (pending, sent, failed int) {
		if err := pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE sent_at IS NULL AND failed_at IS NULL), count(*) FILTER (WHERE sent_at IS NOT NULL), count(*) FILTER (WHERE failed_at IS NOT NULL)
			FROM notification_outbox WHERE tenant_id=$1`, tenant.ID).Scan(&pending, &sent, &failed); err != nil {
			t.Fatal(err)
		}
		return
	}
	v := 0.2
	now := time.Now().Add(time.Second)
	pending := Status{State: Pending, Since: now, LastEval: now, Value: &v}
	if err := as.Save(ctx, &r, nil, pending); err != nil {
		t.Fatal(err)
	}
	if p, _, _ := outbox(); p != 0 {
		t.Fatal("pending must not notify")
	}
	now = now.Add(time.Minute)
	firing := Status{State: Firing, Since: now, LastEval: now, Value: &v}
	if err := as.Save(ctx, &r, &pending, firing); err != nil {
		t.Fatal(err)
	}
	if p, _, _ := outbox(); p != 1 {
		t.Fatalf("a warning reaches only the info channel that is enabled: %d rows", p)
	}
	if n, err := w.Once(ctx); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if _, s, _ := outbox(); s != 1 || len(got) != 1 {
		t.Fatalf("sent %d, received %d", s, len(got))
	}
	embed := got[0]["embeds"].([]any)[0].(map[string]any)
	if embed["title"] != "Firing: payment errors" || embed["url"] != "https://nochaos.io/alerts/"+r.ID {
		t.Fatalf("%v", embed)
	}
	if n, _ := w.Once(ctx); n != 0 {
		t.Fatal("a sent message is never sent again")
	}

	// Back to ok: resolved, but the provider is down (5xx): retried later.
	mu.Lock()
	status = http.StatusBadGateway
	mu.Unlock()
	now = now.Add(time.Minute)
	ok := Status{State: OK, Since: now, LastEval: now, Value: &v}
	if err := as.Save(ctx, &r, &firing, ok); err != nil {
		t.Fatal(err)
	}
	if n, _ := w.Once(ctx); n != 1 {
		t.Fatal("resolved not claimed")
	}
	var attempts int
	var next time.Time
	if err := pool.QueryRow(ctx, `SELECT attempts, next_attempt_at FROM notification_outbox WHERE tenant_id=$1 AND transition='resolved'`, tenant.ID).Scan(&attempts, &next); err != nil {
		t.Fatal(err)
	}
	if attempts != 1 || time.Until(next) < 50*time.Second {
		t.Fatalf("5xx must back off: attempts %d, next in %s", attempts, time.Until(next))
	}
	if c, _ := ns.Get(ctx, tenant.ID, all.ID); c.LastError == "" {
		t.Fatal("the channel shows the last error")
	}

	// The webhook was deleted (404): given up at once.
	mu.Lock()
	status = http.StatusNotFound
	mu.Unlock()
	if _, err := pool.Exec(ctx, `UPDATE notification_outbox SET next_attempt_at=now() WHERE tenant_id=$1`, tenant.ID); err != nil {
		t.Fatal(err)
	}
	if n, _ := w.Once(ctx); n != 1 {
		t.Fatal("retry not claimed")
	}
	if _, _, f := outbox(); f != 1 {
		t.Fatal("404 must give up")
	}

	// A critical rule reaches the pager too; deleting a channel drops its queue.
	r2 := base()
	r2.Name, r2.TenantID, r2.Enabled = "db down", tenant.ID, true
	if err := as.Create(ctx, &r2); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Minute)
	if err := as.Save(ctx, &r2, nil, Status{State: Firing, Since: now, LastEval: now}); err != nil {
		t.Fatal(err)
	}
	if p, _, _ := outbox(); p != 2 {
		t.Fatalf("critical: team and pager, got %d", p)
	}
	if err := ns.Delete(ctx, tenant.ID, pager.ID); err != nil {
		t.Fatal(err)
	}
	if p, _, _ := outbox(); p != 1 {
		t.Fatal("deleting a channel drops its pending messages")
	}
}

// A muted rule still records its transitions but enqueues nothing; once the
// mute ends (or is lifted) notifications flow again.
func TestMutedRuleDoesNotNotify(t *testing.T) {
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	n := "m" + ids.TenantID()
	_, tenant, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
	if err != nil {
		t.Fatal(err)
	}
	// The worker claims every tenant's rows: leave none behind for other tests.
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM notification_outbox WHERE tenant_id=$1`, tenant.ID)
	}()
	cipher, _ := notify.NewCipher("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	ns := &notify.Store{DB: pool, Cipher: cipher}
	if err := ns.Create(ctx, tenant.ID, &notify.Channel{Kind: notify.Slack, Name: "team", MinSeverity: "info", Enabled: true}, "https://hooks.slack.com/services/T/B/X"); err != nil {
		t.Fatal(err)
	}
	as := &Store{DB: pool}
	r := base()
	r.TenantID, r.Enabled = tenant.ID, true
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	rows := func() (outbox, history int) {
		if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM notification_outbox WHERE tenant_id=$1), (SELECT count(*) FROM alert_history WHERE tenant_id=$1)`, tenant.ID).Scan(&outbox, &history); err != nil {
			t.Fatal(err)
		}
		return
	}
	until := time.Now().Add(time.Hour)
	if err := as.Mute(ctx, tenant.ID, r.ID, &until); err != nil {
		t.Fatal(err)
	}
	if v, err := as.Get(ctx, tenant.ID, r.ID); err != nil || v.MutedUntil == nil {
		t.Fatalf("muted_until not returned: %v %v", v.MutedUntil, err)
	}
	v := 0.3
	now := time.Now().Add(time.Second)
	firing := Status{State: Firing, Since: now, LastEval: now, Value: &v}
	if err := as.Save(ctx, &r, nil, firing); err != nil {
		t.Fatal(err)
	}
	if o, h := rows(); o != 0 || h != 1 {
		t.Fatalf("muted: outbox %d (want 0), history %d (want 1)", o, h)
	}
	if err := as.Mute(ctx, tenant.ID, r.ID, nil); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Minute)
	ok := Status{State: OK, Since: now, LastEval: now, Value: &v}
	if err := as.Save(ctx, &r, &firing, ok); err != nil {
		t.Fatal(err)
	}
	if o, _ := rows(); o != 1 {
		t.Fatalf("unmuted: resolved must be enqueued, outbox %d", o)
	}
	if err := as.Mute(ctx, tenant.ID, "00000000-0000-0000-0000-000000000000", &until); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown rule: %v", err)
	}
}
