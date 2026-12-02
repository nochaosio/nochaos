//go:build integration

package alerts

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// routingSetup opens the database and signs up a fresh tenant whose outbox
// rows are removed at the end (the worker of other tests claims every row).
func routingSetup(t *testing.T, prefix string) (context.Context, *pgxpool.Pool, string, *notify.Store) {
	t.Helper()
	ctx := context.Background()
	pool, err := db.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Skip("no postgres:", err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: pool}
	n := prefix + ids.TenantID()
	_, tenant, _, err := st.Signup(ctx, n+"@example.com", n, "x", "", signals.Personal, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM notification_outbox WHERE tenant_id=$1`, tenant.ID)
	})
	cipher, _ := notify.NewCipher("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	return ctx, pool, tenant.ID, &notify.Store{DB: pool, Cipher: cipher}
}

// outboxRows lists the queued transitions of a tenant per channel name, oldest first.
func outboxRows(t *testing.T, ctx context.Context, pool *pgxpool.Pool, tenant string) []string {
	t.Helper()
	rows, err := pool.Query(ctx, `SELECT c.name || ':' || o.transition FROM notification_outbox o JOIN notification_channels c ON c.id = o.channel_id
		WHERE o.tenant_id=$1 ORDER BY o.id, c.name`, tenant)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

func sameList(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// Issue #94 item 1: an APM rule that stops getting data notifies nodata (its
// kind's default) and "resolved" when data is back; a rule firing for 2 h
// with renotify_every 1 h sends the firing message and 2 reminders, the
// reminder carrying since; the state machine is driven through Save as the
// engine does, reading the stored status back each time.
func TestNoDataAndReminders(t *testing.T) {
	ctx, pool, tenant, ns := routingSetup(t, "nd")
	if err := ns.Create(ctx, tenant, &notify.Channel{Kind: notify.Slack, Name: "team", MinSeverity: "info", Enabled: true}, "https://hooks.slack.com/services/T/B/X"); err != nil {
		t.Fatal(err)
	}
	as := &Store{DB: pool}
	r := base()
	r.TenantID, r.Enabled, r.ForS, r.RenotifyEveryS = tenant, true, 0, 3600
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	v, err := as.Get(ctx, tenant, r.ID)
	if err != nil || !sameList(v.NotifyOn, []string{"firing", "nodata"}) || v.RenotifyEveryS != 3600 || v.ChannelIDs == nil || len(v.ChannelIDs) != 0 {
		t.Fatalf("stored rule: %v %+v", err, v.Rule)
	}
	var stored *string
	if err := pool.QueryRow(ctx, `SELECT notify_on::text FROM alert_rules WHERE id=$1`, r.ID).Scan(&stored); err != nil || stored != nil {
		t.Fatalf("no notify_on submitted is stored as NULL (kind default): %v %v", err, stored)
	}

	now := time.Now().Add(time.Second)
	// step evaluates one result the way Engine.one does.
	step := func(res Result) Status {
		t.Helper()
		v, err := as.Get(ctx, tenant, r.ID)
		if err != nil {
			t.Fatal(err)
		}
		prev := Status{State: OK}
		if v.Status != nil {
			prev = *v.Status
		}
		next := Next(&v.Rule, prev, res, now)
		if err := as.Save(ctx, &v.Rule, v.Status, next); err != nil {
			t.Fatal(err)
		}
		now = now.Add(time.Minute)
		return next
	}
	// First evaluation without data: a new rule is not an incident.
	step(Result{})
	if got := outboxRows(t, ctx, pool, tenant); len(got) != 0 {
		t.Fatalf("nodata on the first evaluation: %v", got)
	}
	step(Result{Value: 0.01, HasData: true})
	step(Result{})                           // traffic stopped
	step(Result{})                           // still no data: one message only
	step(Result{Value: 0.01, HasData: true}) // back
	if got := outboxRows(t, ctx, pool, tenant); !sameList(got, []string{"team:nodata", "team:resolved"}) {
		t.Fatalf("nodata then resolved: %v", got)
	}
	var notified *time.Time
	if err := pool.QueryRow(ctx, `SELECT last_notified_at FROM alert_states WHERE rule_id=$1`, r.ID).Scan(&notified); err != nil || notified != nil {
		t.Fatalf("ok clears last_notified_at: %v %v", err, notified)
	}

	// Fires, then keeps firing for 2 hours, evaluated every minute.
	if _, err := pool.Exec(ctx, `DELETE FROM notification_outbox WHERE tenant_id=$1`, tenant); err != nil {
		t.Fatal(err)
	}
	start := now
	step(Result{Value: 0.5, HasData: true})
	for now.Sub(start) <= 2*time.Hour {
		step(Result{Value: 0.5, HasData: true})
	}
	if got := outboxRows(t, ctx, pool, tenant); !sameList(got, []string{"team:firing", "team:still_firing", "team:still_firing"}) {
		t.Fatalf("firing for 2 h with renotify 1 h: %v", got)
	}
	var payload struct {
		Since *time.Time `json:"since"`
	}
	if err := pool.QueryRow(ctx, `SELECT payload->'since' IS NOT NULL, (payload->>'since')::timestamptz FROM notification_outbox
		WHERE tenant_id=$1 AND transition='still_firing' ORDER BY id LIMIT 1`, tenant).Scan(new(bool), &payload.Since); err != nil || payload.Since == nil || payload.Since.Sub(start).Abs() > time.Second {
		t.Fatalf("reminder carries since: %v %v (start %v)", err, payload.Since, start)
	}

	// Muted: no reminder, and the next one is due as soon as the mute ends.
	until := now.Add(3 * time.Hour)
	if err := as.Mute(ctx, tenant, r.ID, &until); err != nil {
		t.Fatal(err)
	}
	before := len(outboxRows(t, ctx, pool, tenant))
	now = now.Add(2 * time.Hour)
	step(Result{Value: 0.5, HasData: true})
	if got := outboxRows(t, ctx, pool, tenant); len(got) != before {
		t.Fatalf("a muted rule sends no reminder: %v", got)
	}
	if err := as.Mute(ctx, tenant, r.ID, nil); err != nil {
		t.Fatal(err)
	}
	step(Result{Value: 0.5, HasData: true})
	if got := outboxRows(t, ctx, pool, tenant); len(got) != before+1 || got[len(got)-1] != "team:still_firing" {
		t.Fatalf("reminder after the mute: %v", got)
	}

	// Error notifications are opt-in: the editor stores them explicitly.
	r.NotifyOn = []string{"firing", "error"}
	r.RenotifyEveryS = 0
	if err := as.Update(ctx, &r); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM notification_outbox WHERE tenant_id=$1`, tenant); err != nil {
		t.Fatal(err)
	}
	now = time.Now().Add(time.Minute) // after updated_at
	step(Result{Value: 0.01, HasData: true})
	step(Result{})                               // nodata no longer wanted
	step(Result{Value: 0.01, HasData: true})     // back, silently
	step(Result{Err: errors.New("unreachable")}) // error wanted
	step(Result{Err: errors.New("unreachable")}) // once
	step(Result{Value: 0.01, HasData: true})     // resolved
	if got := outboxRows(t, ctx, pool, tenant); !sameList(got, []string{"team:error", "team:resolved"}) {
		t.Fatalf("error then resolved: %v", got)
	}
}

// Issue #94 item 9: a rule routed to channel A never enqueues for channel B;
// channels must be the account's own; deleting the last routed channel puts
// the rule back on every channel.
func TestChannelRouting(t *testing.T) {
	ctx, pool, tenant, ns := routingSetup(t, "cr")
	a := notify.Channel{Kind: notify.Slack, Name: "a", MinSeverity: "info", Enabled: true}
	b := notify.Channel{Kind: notify.Slack, Name: "b", MinSeverity: "info", Enabled: true}
	pager := notify.Channel{Kind: notify.Slack, Name: "pager", MinSeverity: "critical", Enabled: true}
	for _, c := range []*notify.Channel{&a, &b, &pager} {
		if err := ns.Create(ctx, tenant, c, "https://hooks.slack.com/services/T/B/X"); err != nil {
			t.Fatal(err)
		}
	}
	_, _, other, ons := routingSetup(t, "co")
	foreign := notify.Channel{Kind: notify.Slack, Name: "foreign", MinSeverity: "info", Enabled: true}
	if err := ons.Create(ctx, other, &foreign, "https://hooks.slack.com/services/T/B/X"); err != nil {
		t.Fatal(err)
	}

	as := &Store{DB: pool}
	r := base()
	r.TenantID, r.Enabled, r.Severity = tenant, true, "warning"
	r.ChannelIDs = []string{foreign.ID}
	if err := as.Create(ctx, &r); !errors.Is(err, ErrUnknownChannel) {
		t.Fatalf("another account's channel: %v", err)
	}
	r.ChannelIDs = []string{"00000000-0000-0000-0000-000000000000"}
	if err := as.Create(ctx, &r); !errors.Is(err, ErrUnknownChannel) {
		t.Fatalf("unknown channel: %v", err)
	}
	r.ChannelIDs = []string{a.ID, pager.ID}
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	if v, err := as.Get(ctx, tenant, r.ID); err != nil || len(v.ChannelIDs) != 2 {
		t.Fatalf("channel ids read back: %v %v", err, v.ChannelIDs)
	}
	now := time.Now().Add(time.Second)
	firing := Status{State: Firing, Since: now, LastEval: now}
	if err := as.Save(ctx, &r, nil, firing); err != nil {
		t.Fatal(err)
	}
	// b is not routed; the pager is routed but takes only critical.
	if got := outboxRows(t, ctx, pool, tenant); !sameList(got, []string{"a:firing"}) {
		t.Fatalf("routed to a only: %v", got)
	}

	// Deleting a takes it out of the rule; the pager remains.
	if err := ns.Delete(ctx, tenant, a.ID); err != nil {
		t.Fatal(err)
	}
	if v, _ := as.Get(ctx, tenant, r.ID); !sameList(v.ChannelIDs, []string{pager.ID}) {
		t.Fatalf("deleted channel removed from the rule: %v", v.ChannelIDs)
	}
	// Deleting the last routed channel: every channel again (never silenced).
	if err := ns.Delete(ctx, tenant, pager.ID); err != nil {
		t.Fatal(err)
	}
	v, _ := as.Get(ctx, tenant, r.ID)
	var raw *string
	if err := pool.QueryRow(ctx, `SELECT channel_ids::text FROM alert_rules WHERE id=$1`, r.ID).Scan(&raw); err != nil || raw != nil || len(v.ChannelIDs) != 0 {
		t.Fatalf("no routed channel left: NULL in the database, [] in the API: %v %v %v", err, raw, v.ChannelIDs)
	}
	now = now.Add(time.Minute)
	ok := Status{State: OK, Since: now, LastEval: now}
	if err := as.Save(ctx, &v.Rule, &firing, ok); err != nil {
		t.Fatal(err)
	}
	if got := outboxRows(t, ctx, pool, tenant); !sameList(got, []string{"b:resolved"}) {
		t.Fatalf("back on every channel: %v", got)
	}
	// Enqueue without routing stays as it was.
	if err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		return notify.Enqueue(ctx, tx, tenant, notify.Event{Transition: "firing", RuleName: "x", Severity: "critical"})
	}); err != nil {
		t.Fatal(err)
	}
	if got := outboxRows(t, ctx, pool, tenant); len(got) != 2 {
		t.Fatalf("Enqueue reaches every channel: %v", got)
	}
}

// Issue #94 item 5: slo rules must name an SLO of the account and pass the
// database's kind check.
func TestSLORuleStore(t *testing.T) {
	ctx, pool, tenant, _ := routingSetup(t, "sl")
	as := &Store{DB: pool}
	sloID := fmt.Sprintf("%016x", time.Now().UnixNano())
	r := Rule{Name: "checkout SLO", Kind: KindSLO, TenantID: tenant, Severity: "critical", Enabled: true, Config: Config{SLO: sloID, Metric: "page"}}
	if err := as.Create(ctx, &r); !errors.Is(err, ErrUnknownSLO) {
		t.Fatalf("unknown SLO: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO slos (id, tenant_id, name, environment, service, sli, objective, window_days)
		VALUES ($2, $1, 'checkout', 'production', 'checkout', 'availability', 0.999, 30)`, tenant, sloID); err != nil {
		t.Fatal(err)
	}
	if err := as.Create(ctx, &r); err != nil {
		t.Fatal(err)
	}
	v, err := as.Get(ctx, tenant, r.ID)
	if err != nil || v.Kind != KindSLO || v.Config.SLO != sloID || v.Op != ">=" || v.Threshold != 1 || !sameList(v.NotifyOn, []string{"firing"}) {
		t.Fatalf("%v %+v", err, v.Rule)
	}
}
