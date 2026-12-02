//go:build integration

package collector

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
)

// BenchmarkIngest appends batches to one session of a plan without replay:
// the index update in PostgreSQL dominates, the rest is the analysis.
func BenchmarkIngest(b *testing.B) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		b.Skip("DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := db.Connect(ctx, dsn)
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		b.Fatal(err)
	}
	const tenant = "cbench01"
	if _, err := pool.Exec(ctx, `DELETE FROM rum_sessions WHERE tenant_id = $1`, tenant); err != nil {
		b.Fatal(err)
	}
	svc := New(Config{MaxBodyBytes: 8 << 20, UsageFlush: time.Hour, PlanLimits: planLimits}, &rumstore.Store{DB: pool}, objstore.NewMemory(),
		fixedPlans{tenant: "starter"}, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	c := Caller{TenantID: tenant, Environment: "production"}
	base := time.Now().Add(-time.Minute).UnixMilli()
	ev := func(ts int64, typ int, data string) json.RawMessage {
		return json.RawMessage(fmt.Sprintf(`{"type":%d,"timestamp":%d,"data":%s}`, typ, base+ts, data))
	}
	first := &EventsIn{SessionID: sid, Seq: 1, Events: []json.RawMessage{
		ev(0, 4, `{"href":"https://shop.example.com/","width":1280,"height":720}`),
		ev(1, 2, `{"node":{"type":0,"childNodes":[]},"initialOffset":{"top":0,"left":0}}`),
	}}
	if _, err := svc.Ingest(ctx, c, first); err != nil {
		b.Fatal(err)
	}
	events := make([]json.RawMessage, 0, 20)
	for i := range 20 {
		events = append(events, ev(int64(100+i), 3, `{"source":1,"positions":[{"x":10,"y":20,"id":1,"timeOffset":0}]}`))
	}
	seq := 1
	b.ReportAllocs()
	for b.Loop() {
		seq++
		if _, err := svc.Ingest(ctx, c, &EventsIn{SessionID: sid, Seq: seq, Events: events}); err != nil {
			b.Fatal(err)
		}
	}
}
