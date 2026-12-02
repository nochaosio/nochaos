//go:build integration

package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Runs against the throwaway PostgreSQL of `make test-integration`.
func setup(t *testing.T) (*Service, *rumstore.Store, *objstore.Memory, fixedPlans) {
	t.Helper()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := db.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM rum_sessions WHERE tenant_id LIKE 'c%'; DELETE FROM usage_minute WHERE signal = 'sessions'; DELETE FROM usage_day WHERE signal = 'sessions'`); err != nil {
		t.Fatal(err)
	}
	st := &rumstore.Store{DB: pool}
	obj := objstore.NewMemory()
	// cstart01 is on a signals-only plan (the hidden test plan: every paid
	// plan offered includes session replay).
	plans := fixedPlans{"cpro0001": "pro", "cstart01": "test-s"}
	svc := New(Config{MaxBodyBytes: 8 << 20, UsageFlush: time.Hour, PlanLimits: planLimits}, st, obj, plans, metrics.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	// Replay engine covered with an explicit test entitlement.
	replay := entitlement{ID: "pro", RUM: edition.RUM{Replay: true, MaxSessionBytes: 64 << 20, MaxSessionHours: 8}, StorageBytes: sessionsBytes, RetentionDays: 7}
	svc.plans.c.Set("cpro0001", &replay)
	return svc, st, obj, plans
}

const sid = "0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e"

func batch(seq int, events ...string) string {
	body := fmt.Sprintf(`{"session_id":%q,"seq":%d,"events":[%s]`, sid, seq, strings.Join(events, ","))
	if seq == 1 {
		body += `,"meta":{"sdk":"nochaos-browser","sdk_version":"1.0.0","entry_url":"https://shop.example.com/?x=1","user":{"id":"u1","email":"Ana@Example.com"},"client":{"user_agent":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36","screen":{"width":1,"height":1},"language":"pt-BR","timezone":"America/Sao_Paulo"},"attributes":{"plan":"pro"}}`
	}
	return body + "}"
}

func post(t *testing.T, h http.Handler, tenant, path, body string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set(HeaderTenant, tenant)
	req.Header.Set(HeaderEnv, "production")
	req.Header.Set("CF-IPCountry", "br")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestIngestEndToEnd(t *testing.T) {
	svc, st, obj, _ := setup(t)
	h := svc.Handler()
	ctx := context.Background()
	base := time.Now().Add(-time.Minute).UnixMilli()
	ev := func(ts int64, typ int, data string) string {
		return fmt.Sprintf(`{"type":%d,"timestamp":%d,"data":%s}`, typ, base+ts, data)
	}
	meta := ev(0, 4, `{"href":"https://shop.example.com/?x=1","width":1280,"height":720}`)
	snap := ev(1, 2, `{"node":{"type":0,"childNodes":[]},"initialOffset":{"top":0,"left":0}}`)

	// seq 2 before seq 1: a batch without a snapshot creates nothing, and
	// the first batch of a session must carry the snapshot.
	code, _ := post(t, h, "cpro0001", "/v1/rum/events", batch(1, meta))
	if code != http.StatusBadRequest {
		t.Fatalf("no snapshot: %d", code)
	}
	code, out := post(t, h, "cpro0001", "/v1/rum/events", batch(1, meta, snap, ev(500, 6, `{"plugin":"rrweb/console@1","payload":{"level":"error","payload":["boom"]}}`)))
	if code != http.StatusAccepted || out["accepted"].(float64) != 3 || out["replay"] != true {
		t.Fatalf("%d %v", code, out)
	}
	// Retry of the same batch: acknowledged as a duplicate, stored once.
	code, out = post(t, h, "cpro0001", "/v1/rum/events", batch(1, meta, snap))
	if code != http.StatusAccepted || out["duplicate"] != true || out["next_seq"].(float64) != 2 {
		t.Fatalf("duplicate: %d %v", code, out)
	}
	// seq 3 skips 2: accepted, flagged lossy.
	vit := ev(2000, 5, `{"tag":"nochaos/web-vitals@1","payload":{"url":"https://shop.example.com/checkout","metrics":[{"name":"LCP","value":4500},{"name":"CLS","value":0.05}],"navigation":{"type":"navigate","ttfb_ms":300,"load_ms":2200}}}`)
	code, _ = post(t, h, "cpro0001", "/v1/rum/events", batch(3, vit, ev(3000, 4, `{"href":"https://shop.example.com/checkout"}`)))
	if code != http.StatusAccepted {
		t.Fatalf("gap batch: %d", code)
	}
	// Another tenant cannot see or touch the session.
	if _, err := st.Get(ctx, "cstart01", sid); !errors.Is(err, rumstore.ErrNotFound) {
		t.Fatalf("tenant isolation: %v", err)
	}
	m, err := st.Get(ctx, "cpro0001", sid)
	if err != nil {
		t.Fatal(err)
	}
	if m.ChunkCount != 2 || m.EventCount != 5 || !m.HasGaps || m.Status != rum.StatusActive || m.SizeBytes == 0 {
		t.Fatalf("session: chunks %d events %d gaps %v status %s size %d", m.ChunkCount, m.EventCount, m.HasGaps, m.Status, m.SizeBytes)
	}
	if m.User.Email != "ana@example.com" || m.User.Anonymous || m.Client.Browser != "Chrome" || m.Client.DeviceType != rum.DeviceDesktop || m.Country != "BR" {
		t.Fatalf("identity/client: %+v %+v %s", m.User, m.Client, m.Country)
	}
	if m.Client.Screen.Width != 1280 || m.EntryURL != "https://shop.example.com/" || m.Environment != "production" {
		t.Fatalf("meta event wins the viewport, query strings stripped: %+v %s %s", m.Client.Screen, m.EntryURL, m.Environment)
	}
	if m.Counters.ConsoleErrors != 1 || m.Counters.Errors != 1 || m.Counters.Navigations != 2 || len(m.Markers) < 3 {
		t.Fatalf("counters %+v markers %d", m.Counters, len(m.Markers))
	}
	if m.Vitals == nil || *m.Vitals.LCPMs != 4500 || len(m.PageViews) != 1 || m.PageViews[0].URL != "https://shop.example.com/checkout" {
		t.Fatalf("vitals %+v pages %+v", m.Vitals, m.PageViews)
	}
	if m.Attributes["plan"] != "pro" || m.ExitURL != "https://shop.example.com/checkout" {
		t.Fatalf("attributes %v exit %s", m.Attributes, m.ExitURL)
	}
	// The chunks are in the bucket under the tenant's day prefix.
	keys := obj.Keys()
	if len(keys) != 2 {
		t.Fatalf("chunks stored: %v", keys)
	}
	for _, k := range keys {
		if !strings.HasPrefix(k, objstore.DayPrefix("cpro0001", m.StartedAt)) {
			t.Fatalf("key outside the tenant prefix: %s", k)
		}
	}
	r, err := obj.OpenChunk(ctx, m.Chunks[0].Key)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(r)
	r.Close()
	var decoded []json.RawMessage
	if err := json.Unmarshal(raw, &decoded); err != nil || len(decoded) != 3 {
		t.Fatalf("chunk round trip: %v %d", err, len(decoded))
	}

	// Identify and close.
	code, _ = post(t, h, "cpro0001", "/v1/rum/identify", fmt.Sprintf(`{"session_id":%q,"user":{"id":"u1","name":"Ana"}}`, sid))
	if code != http.StatusOK {
		t.Fatalf("identify: %d", code)
	}
	code, _ = post(t, h, "cpro0001", "/v1/rum/sessions/"+sid+"/close", `{"exit_url":"https://shop.example.com/done?t=1"}`)
	if code != http.StatusOK {
		t.Fatalf("close: %d", code)
	}
	code, _ = post(t, h, "cpro0001", "/v1/rum/sessions/"+sid+"/close", ``)
	if code != http.StatusOK {
		t.Fatalf("closing twice is fine: %d", code)
	}
	m, _ = st.Get(ctx, "cpro0001", sid)
	if m.Status != rum.StatusClosed || m.User.Name != "Ana" || m.ExitURL != "https://shop.example.com/done" || m.EndedAt == nil || m.DurationMs != 3000 {
		t.Fatalf("closed: %s %s %s %v %d", m.Status, m.User.Name, m.ExitURL, m.EndedAt, m.DurationMs)
	}
	// Events after close are refused.
	code, _ = post(t, h, "cpro0001", "/v1/rum/events", batch(4, ev(4000, 3, `{"source":0}`)))
	if code != http.StatusConflict {
		t.Fatalf("after close: %d", code)
	}

	// Search, facets and statistics see it.
	res, err := st.Search(ctx, rumstore.Query{TenantID: "cpro0001", From: time.Now().Add(-time.Hour), To: time.Now(), Text: "ana@", HasErrors: ptr(true)})
	if err != nil || res.Total != 1 || res.Sessions[0].SessionID != sid || res.Facets["browser"][0].Value != "Chrome" {
		t.Fatalf("search: %v %+v", err, res)
	}
	w := rumstore.Window{TenantID: "cpro0001", From: time.Now().Add(-time.Hour), To: time.Now()}
	ov, err := st.Overview(ctx, w)
	if err != nil || ov.Sessions != 1 || ov.ErrorSessions != 1 || ov.UniqueUsers != 1 || len(ov.Series) == 0 {
		t.Fatalf("overview: %v %+v", err, ov)
	}
	// A list of environments (= ANY of a text[]) finds it; a list without
	// its environment does not.
	for _, tc := range []struct {
		envs []string
		want int64
	}{{[]string{"production", "staging"}, 1}, {[]string{"production"}, 1}, {[]string{"qa", "staging"}, 0}} {
		lw := w
		lw.Environments = tc.envs
		if lov, err := st.Overview(ctx, lw); err != nil || int64(lov.Sessions) != tc.want {
			t.Fatalf("overview envs %v: %v %+v", tc.envs, err, lov)
		}
		if lres, err := st.Search(ctx, rumstore.Query{TenantID: "cpro0001", Environments: tc.envs, From: time.Now().Add(-time.Hour), To: time.Now()}); err != nil || int64(lres.Total) != tc.want {
			t.Fatalf("search envs %v: %v %+v", tc.envs, err, lres)
		}
		if lv, err := st.Vitals(ctx, lw); err != nil || int64(lv.PageViews) != tc.want {
			t.Fatalf("vitals envs %v: %v %+v", tc.envs, err, lv)
		}
	}
	v, err := st.Vitals(ctx, w)
	if err != nil || v.PageViews != 1 || len(v.Metrics) != 2 || v.Metrics[0].Name != "LCP" || v.Metrics[0].Rating != "poor" {
		t.Fatalf("vitals: %v %+v", err, v)
	}
	pages, err := st.Pages(ctx, w, 10)
	if err != nil || len(pages) != 1 || pages[0].Rating != "poor" || pages[0].ErrorRate != 1 {
		t.Fatalf("pages: %v %+v", err, pages)
	}
	p75, n, err := st.VitalP75(ctx, w, "LCP", "https://shop.example.com/check")
	if err != nil || n != 1 || p75 != 4500 {
		t.Fatalf("p75: %v %d %v", err, n, p75)
	}
	attrs, err := st.Attributes(ctx, w)
	if err != nil || len(attrs) != 1 || attrs[0].Key != "plan" {
		t.Fatalf("attributes: %v %+v", err, attrs)
	}

	// Usage reached the usage tables after a flush.
	svc.usage.flush(ctx, svc.log)
	if n, err := st.MonthBytes(ctx, "cpro0001"); err != nil || n != m.SizeBytes {
		t.Fatalf("usage: %v %d want %d", err, n, m.SizeBytes)
	}

	// Erasure removes the session and its recording.
	erased, err := st.EraseUser(ctx, "cpro0001", "ana@example.com")
	if err != nil || len(erased) != 1 {
		t.Fatal(err, erased)
	}
	if _, err := st.Get(ctx, "cpro0001", sid); !errors.Is(err, rumstore.ErrNotFound) {
		t.Fatal("erased session still indexed")
	}
}

func TestSignalsOnlyPlanKeepsSignalsWithoutRecording(t *testing.T) {
	svc, st, obj, _ := setup(t)
	h := svc.Handler()
	base := time.Now().UnixMilli()
	ev := func(ts int64, typ int, data string) string {
		return fmt.Sprintf(`{"type":%d,"timestamp":%d,"data":%s}`, typ, base+ts, data)
	}
	code, out := post(t, h, "cstart01", "/v1/rum/events", batch(1,
		ev(0, 4, `{"href":"https://a/","width":10,"height":10}`), ev(1, 2, `{"node":{}}`),
		ev(10, 3, `{"source":2,"type":2,"x":1,"y":1,"id":5}`), ev(200, 3, `{"source":2,"type":2,"x":1,"y":1,"id":5}`), ev(400, 3, `{"source":2,"type":2,"x":1,"y":1,"id":5}`)))
	if code != http.StatusAccepted || out["replay"] != false {
		t.Fatalf("%d %v", code, out)
	}
	m, err := st.Get(context.Background(), "cstart01", sid)
	if err != nil {
		t.Fatal(err)
	}
	if m.Replay || m.ChunkCount != 0 || m.SizeBytes != 0 || m.EventCount != 5 || m.Counters.RageClicks != 1 || len(obj.Keys()) != 0 {
		t.Fatalf("no recording but every signal: %+v chunks %d size %d keys %d", m.Counters, m.ChunkCount, m.SizeBytes, len(obj.Keys()))
	}
}

// A first batch older than the plan's maximum session age is refused with
// 409, and no session row is left behind (a ghost listed in 7d views).
func TestRefusedOldSessionLeavesNoGhost(t *testing.T) {
	svc, st, _, _ := setup(t)
	h := svc.Handler()
	base := time.Now().Add(-72 * time.Hour).UnixMilli()
	code, _ := post(t, h, "cstart01", "/v1/rum/events", batch(1,
		fmt.Sprintf(`{"type":4,"timestamp":%d,"data":{"href":"https://a/","width":10,"height":10}}`, base),
		fmt.Sprintf(`{"type":2,"timestamp":%d,"data":{"node":{}}}`, base+1)))
	if code != http.StatusConflict {
		t.Fatalf("old session: %d", code)
	}
	if _, err := st.Get(context.Background(), "cstart01", sid); !errors.Is(err, rumstore.ErrNotFound) {
		t.Fatalf("a refused batch left a session behind: %v", err)
	}
}

func TestChunkIsWrittenBeforeTheIndex(t *testing.T) {
	svc, st, obj, _ := setup(t)
	obj.Fail = fmt.Errorf("bucket down")
	h := svc.Handler()
	base := time.Now().UnixMilli()
	code, _ := post(t, h, "cpro0001", "/v1/rum/events", batch(1, fmt.Sprintf(`{"type":2,"timestamp":%d,"data":{}}`, base)))
	if code != http.StatusInternalServerError {
		t.Fatalf("%d", code)
	}
	// The row exists (created before the chunk) but references no chunk:
	// nothing promises data the bucket does not have.
	m, err := st.Get(context.Background(), "cpro0001", sid)
	if err != nil || m.ChunkCount != 0 || m.EventCount != 0 {
		t.Fatalf("%v %+v", err, m)
	}
	obj.Fail = nil
	if code, _ := post(t, h, "cpro0001", "/v1/rum/events", batch(1, fmt.Sprintf(`{"type":2,"timestamp":%d,"data":{}}`, base))); code != http.StatusAccepted {
		t.Fatalf("retry after the bucket is back: %d", code)
	}
}

func TestSessionByteCapAndQuota(t *testing.T) {
	svc, st, _, _ := setup(t)
	h := svc.Handler()
	base := time.Now().UnixMilli()
	big := fmt.Sprintf(`{"type":2,"timestamp":%d,"data":{"pad":%q}}`, base, strings.Repeat("x", 200_000))
	if code, _ := post(t, h, "cpro0001", "/v1/rum/events", batch(1, big)); code != http.StatusAccepted {
		t.Fatalf("%d", code)
	}
	// Pretend the session already holds more than the plan's cap.
	if _, err := st.DB.Exec(context.Background(), `UPDATE rum_sessions SET size_bytes = 200 * 1024 * 1024 WHERE id = $1`, sid); err != nil {
		t.Fatal(err)
	}
	if code, _ := post(t, h, "cpro0001", "/v1/rum/events", batch(2, big)); code != http.StatusRequestEntityTooLarge {
		t.Fatalf("session cap: %d", code)
	}
	// The tenant's total past the plan storage limit: 429 with Retry-After.
	svc.storage.c.Set("cpro0001", 1<<60)
	if _, err := st.DB.Exec(context.Background(), `UPDATE rum_sessions SET size_bytes = 1 WHERE id = $1`, sid); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/v1/rum/events", strings.NewReader(batch(2, big)))
	req.Header.Set(HeaderTenant, "cpro0001")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("quota: %d", rec.Code)
	}
	var buf bytes.Buffer
	_ = buf
}

func ptr[T any](v T) *T { return &v }

func TestLateBatchFillsItsGap(t *testing.T) {
	// Seq 3 overtakes seq 2. Seq 2 must still be stored (it is not a
	// retry), the gap must clear once it arrives, and a second copy of
	// seq 2 must then be a duplicate.
	svc, st, _, _ := setup(t)
	h := svc.Handler()
	ctx := context.Background()
	base := time.Now().Add(-time.Minute).UnixMilli()
	ev := func(ts int64, typ int, data string) string {
		return fmt.Sprintf(`{"type":%d,"timestamp":%d,"data":%s}`, typ, base+ts, data)
	}
	move := `{"source":1,"positions":[{"x":1,"y":1,"id":1,"timeOffset":0}]}`
	if code, out := post(t, h, "cpro0001", "/v1/rum/events", batch(1, ev(0, 4, `{"href":"https://a.example/","width":1,"height":1}`), ev(1, 2, `{"node":{"type":0,"childNodes":[]},"initialOffset":{"top":0,"left":0}}`))); code != http.StatusAccepted {
		t.Fatalf("seq 1: %d %v", code, out)
	}
	if code, out := post(t, h, "cpro0001", "/v1/rum/events", batch(3, ev(3000, 3, move), ev(3001, 3, move))); code != http.StatusAccepted || out["duplicate"] == true {
		t.Fatalf("seq 3: %d %v", code, out)
	}
	m, err := st.Get(ctx, "cpro0001", sid)
	if err != nil || !m.HasGaps || m.ChunkCount != 2 {
		t.Fatalf("after the jump: %v gaps=%v chunks=%d", err, m.HasGaps, m.ChunkCount)
	}
	code, out := post(t, h, "cpro0001", "/v1/rum/events", batch(2, ev(2000, 3, move), ev(2001, 3, move), ev(2002, 3, move)))
	if code != http.StatusAccepted || out["duplicate"] == true || out["accepted"].(float64) != 3 {
		t.Fatalf("late seq 2 must be stored, got %d %v", code, out)
	}
	m, err = st.Get(ctx, "cpro0001", sid)
	if err != nil || m.HasGaps || m.ChunkCount != 3 || m.EventCount != 7 {
		t.Fatalf("after the late batch: %v gaps=%v chunks=%d events=%d", err, m.HasGaps, m.ChunkCount, m.EventCount)
	}
	if len(m.Chunks) != 3 || m.Chunks[0].Seq != 1 || m.Chunks[1].Seq != 2 || m.Chunks[2].Seq != 3 {
		t.Fatalf("chunks must come back in sequence order for the player: %+v", m.Chunks)
	}
	if code, out := post(t, h, "cpro0001", "/v1/rum/events", batch(2, ev(2000, 3, move))); code != http.StatusAccepted || out["duplicate"] != true {
		t.Fatalf("second copy of seq 2 must be a duplicate: %d %v", code, out)
	}
	if m, _ = st.Get(ctx, "cpro0001", sid); m.EventCount != 7 || m.ChunkCount != 3 {
		t.Fatalf("duplicate changed the session: events=%d chunks=%d", m.EventCount, m.ChunkCount)
	}
}
