package dataexport

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/ptrace"

	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

// ---------------------------------------------------------------- config

func TestValidate(t *testing.T) {
	ok := Destination{Endpoint: "https://s3.us-east-1.amazonaws.com/", Region: "us-east-1", Bucket: "acme-telemetry", Prefix: "/nochaos/prod/", AccessKeyID: "AKIA"}
	ok.Normalize()
	if err := ok.Validate(); err != nil {
		t.Fatalf("valid destination refused: %v", err)
	}
	if ok.Endpoint != "s3.us-east-1.amazonaws.com" || !ok.UseTLS || ok.Prefix != "nochaos/prod" || len(ok.Signals) != 4 {
		t.Fatalf("normalize: %+v", ok)
	}
	plain := Destination{Endpoint: "http://minio.local:9000", Bucket: "b12", AccessKeyID: "k"}
	plain.Normalize()
	if plain.UseTLS || plain.Endpoint != "minio.local:9000" {
		t.Fatalf("http scheme: %+v", plain)
	}
	for name, mut := range map[string]func(*Destination){
		"no endpoint":       func(d *Destination) { d.Endpoint = "" },
		"endpoint path":     func(d *Destination) { d.Endpoint = "s3.example.com/x" },
		"endpoint userinfo": func(d *Destination) { d.Endpoint = "u@s3.example.com" },
		"bad port":          func(d *Destination) { d.Endpoint = "s3.example.com:99999" },
		"upper bucket":      func(d *Destination) { d.Bucket = "Acme" },
		"short bucket":      func(d *Destination) { d.Bucket = "ab" },
		"dotdot prefix":     func(d *Destination) { d.Prefix = "a/../b" },
		"empty segment":     func(d *Destination) { d.Prefix = "a//b" },
		"control prefix":    func(d *Destination) { d.Prefix = "a\nb" },
		"unknown signal":    func(d *Destination) { d.Signals = []Signal{"profiles"} },
		"no access key":     func(d *Destination) { d.AccessKeyID = "" },
		"bad region":        func(d *Destination) { d.Region = "us east" },
	} {
		d := ok
		mut(&d)
		var ve ValidationError
		if err := d.Validate(); !errors.As(err, &ve) {
			t.Errorf("%s: want a ValidationError, got %v", name, err)
		}
	}
}

func TestObjectKeyLayout(t *testing.T) {
	at := time.Date(2026, 12, 2, 21, 5, 9, 0, time.FixedZone("BRT", -3*3600))
	got := ObjectKey("nochaos/prod", Logs, "production", at, "data-export-0-ab12", 7)
	want := "nochaos/prod/logs/env=production/year=2026/month=12/day=03/hour=00/20261203T000509Z-data-export-0-ab12-000007.jsonl.gz"
	if got != want {
		t.Fatalf("key\n got %s\nwant %s", got, want)
	}
	if k := ObjectKey("", Spans, "../etc", at, "w", 1); !strings.HasPrefix(k, "spans/env=.._etc/") || strings.Contains(k, "/../") {
		t.Fatalf("env must stay one segment: %s", k)
	}
	if k := ObjectKey("", Events, "", at, "w", 1); !strings.HasPrefix(k, "events/env=unknown/") {
		t.Fatalf("empty env: %s", k)
	}
	if TestKey("") != "_nochaos/connection-test" || TestKey("p") != "p/_nochaos/connection-test" {
		t.Fatal("test key")
	}
	if w := WriterID("Data_Export-7d9f.svc", "ab12"); w != "data-export-7d9f-svc-ab12" {
		t.Fatalf("writer id %q", w)
	}
}

func TestCipher(t *testing.T) {
	notify := strings.Repeat("ab", 32)
	c, err := NewCipher("", notify)
	if err != nil || c == nil {
		t.Fatalf("derived key: %v", err)
	}
	sealed, err := c.Seal("acme0001", "s3cr3t")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("s3cr3t")) {
		t.Fatal("secret in clear text")
	}
	if got, err := c.Open("acme0001", sealed); err != nil || got != "s3cr3t" {
		t.Fatalf("open: %q %v", got, err)
	}
	if _, err := c.Open("other001", sealed); err == nil {
		t.Fatal("a ciphertext must not open for another tenant")
	}
	// The derived key is not NOTIFY_KEY itself (domain separation).
	direct, _ := NewCipher(notify, "")
	if _, err := direct.Open("acme0001", sealed); err == nil {
		t.Fatal("derived key must differ from NOTIFY_KEY")
	}
	if c, err := NewCipher("", ""); c != nil || err != nil {
		t.Fatal("no key: nil cipher")
	}
	var nilc *Cipher
	if _, err := nilc.Seal("t", "x"); !errors.Is(err, ErrNoKey) {
		t.Fatal("nil cipher must fail with ErrNoKey")
	}
	if _, err := NewCipher("zz", ""); err == nil {
		t.Fatal("bad key accepted")
	}
}

// ---------------------------------------------------------------- encode

func tracesProto(t *testing.T, envs ...string) []byte {
	t.Helper()
	td := ptrace.NewTraces()
	for _, env := range envs {
		rs := td.ResourceSpans().AppendEmpty()
		rs.Resource().Attributes().PutStr("service.name", "checkout")
		rs.Resource().Attributes().PutStr("tenant.id", "acme0001")
		if env != "" {
			rs.Resource().Attributes().PutStr("deployment.environment.name", env)
		}
		sp := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
		sp.SetName("GET /pay")
		sp.Attributes().PutStr("user.email", "ana@empresa.com")
	}
	b, err := (&ptrace.ProtoMarshaler{}).MarshalTraces(td)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func logsProto(t *testing.T, env string) []byte {
	t.Helper()
	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	rl.Resource().Attributes().PutStr("deployment.environment.name", env)
	rl.ScopeLogs().AppendEmpty().LogRecords().AppendEmpty().Body().SetStr("hello")
	b, _ := (&plog.ProtoMarshaler{}).MarshalLogs(ld)
	return b
}

func emailMasker(t *testing.T) *privacy.Masker {
	t.Helper()
	p := privacy.Policy{Salt: "x"}
	for _, r := range privacy.Defaults() {
		if r.Name == "email" {
			r.Action, r.Enabled = privacy.Mask, true
			p.Rules = append(p.Rules, r)
		}
	}
	m, err := privacy.Compile(p)
	if err != nil || !m.Active() {
		t.Fatalf("masker: %v", err)
	}
	return m
}

func TestEncodeSplitsByEnvironmentMasksAndDropsTenant(t *testing.T) {
	lines, err := Encode(Spans, tracesProto(t, "production", "staging", "production", ""), emailMasker(t))
	if err != nil {
		t.Fatal(err)
	}
	envs := map[string]int{}
	for _, l := range lines {
		td, err := (&ptrace.JSONUnmarshaler{}).UnmarshalTraces(l.JSON)
		if err != nil {
			t.Fatalf("line is not OTLP JSON: %v", err)
		}
		envs[l.Env] += td.ResourceSpans().Len()
		s := string(l.JSON)
		if strings.Contains(s, "acme0001") || strings.Contains(s, "tenant.id") {
			t.Fatal("tenant id leaked into the export")
		}
		if strings.Contains(s, "ana@empresa.com") {
			t.Fatal("data controls not applied")
		}
		if bytes.ContainsRune(l.JSON, '\n') {
			t.Fatal("a line must not contain a newline")
		}
	}
	if envs["production"] != 2 || envs["staging"] != 1 || envs[UnknownEnv] != 1 {
		t.Fatalf("split by env: %v", envs)
	}
}

func TestEncodeEvent(t *testing.T) {
	in := []byte(`{"tenant_id":"acme0001","timestamp":"2026-12-02 10:00:00.000","event_type":"signup","environment":"staging","body":{"email":"ana@empresa.com","id":12345678901234567890}}`)
	lines, err := Encode(Events, in, emailMasker(t))
	if err != nil || len(lines) != 1 {
		t.Fatalf("%v %v", lines, err)
	}
	s := string(lines[0].JSON)
	if lines[0].Env != "staging" || strings.Contains(s, "tenant_id") || strings.Contains(s, "ana@empresa.com") || !strings.Contains(s, "12345678901234567890") {
		t.Fatalf("event: env=%s %s", lines[0].Env, s)
	}
	if _, err := Encode(Events, []byte("not json"), nil); err == nil {
		t.Fatal("bad event accepted")
	}
	if _, err := Encode(Logs, []byte{0xff, 0x01}, nil); err == nil {
		t.Fatal("bad protobuf accepted")
	}
}

// ---------------------------------------------------------------- exporter

type fakeSource struct {
	mu      sync.Mutex
	batches [][]Record
	commits int
	polled  int // records handed out
	done    func()
}

func (s *fakeSource) Poll(ctx context.Context) ([]Record, error) {
	s.mu.Lock()
	if len(s.batches) > 0 {
		b := s.batches[0]
		s.batches = s.batches[1:]
		s.polled += len(b)
		s.mu.Unlock()
		return b, nil
	}
	done := s.done
	s.mu.Unlock()
	if done != nil {
		done()
	}
	<-ctx.Done()
	return nil, ctx.Err()
}

func (s *fakeSource) Commit(context.Context) error {
	s.mu.Lock()
	s.commits++
	s.mu.Unlock()
	return nil
}

type fakeDests map[string]Destination

func (f fakeDests) Lookup(t string) (Destination, bool) { d, ok := f[t]; return d, ok }

type put struct {
	tenant, key string
	lines       []string
}

type fakeUploader struct {
	mu   sync.Mutex
	puts []put
	fail map[string]error // by tenant
}

func (u *fakeUploader) Put(_ context.Context, d Destination, key string, body []byte) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if err := u.fail[d.TenantID]; err != nil {
		return err
	}
	zr, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		return err
	}
	var lines []string
	sc := bufio.NewScanner(zr)
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		lines = append(lines, sc.Text())
	}
	u.puts = append(u.puts, put{tenant: d.TenantID, key: key, lines: lines})
	return nil
}

func (u *fakeUploader) Test(context.Context, Destination) error { return nil }

func dest(tenant string, sigs ...Signal) Destination {
	return Destination{TenantID: tenant, Enabled: true, Endpoint: "s3.example.com", Bucket: "b-" + tenant, Prefix: "pfx", AccessKeyID: "k", Signals: sigs}
}

func event(tenant, env string) Record {
	b, _ := json.Marshal(map[string]any{"tenant_id": tenant, "environment": env, "event_type": "x", "body": map[string]any{"n": 1}})
	return Record{Topic: "events.raw", Tenant: tenant, Value: b}
}

// run drives the exporter over the source's batches and stops it once
// they are consumed.
func run(t *testing.T, e *Exporter, src *fakeSource) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	src.done = cancel
	e.Source = src
	if e.Log == nil {
		e.Log = slogDiscard()
	}
	if err := e.Run(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestExporterRoutesTenantsSignalsAndEnvironments(t *testing.T) {
	up := &fakeUploader{}
	src := &fakeSource{batches: [][]Record{{
		{Topic: "otlp.traces", Tenant: "acme0001", Value: tracesProto(t, "production", "staging")},
		{Topic: "otlp.logs", Tenant: "acme0001", Value: logsProto(t, "production")}, // logs not wanted by acme
		event("acme0001", "production"),
		event("beta0001", "production"), // beta exports events only
		{Topic: "otlp.traces", Tenant: "beta0001", Value: tracesProto(t, "production")},
		event("none0001", "production"), // no destination
		{Topic: "unknown.topic", Tenant: "acme0001", Value: []byte("x")},
	}}}
	e := &Exporter{
		Destinations: fakeDests{"acme0001": dest("acme0001", Spans, Events), "beta0001": dest("beta0001", Events)},
		Uploader:     up, Writer: "w1", FlushInterval: time.Hour,
	}
	run(t, e, src)

	got := map[string]int{}
	for _, p := range up.puts {
		parts := strings.SplitN(p.key, "/", 4) // pfx/<signal>/env=<env>/...
		got[p.tenant+" "+parts[1]+" "+parts[2]] += len(p.lines)
		if parts[0] != "pfx" {
			t.Fatalf("prefix missing: %s", p.key)
		}
	}
	want := map[string]int{
		"acme0001 spans env=production":  1,
		"acme0001 spans env=staging":     1,
		"acme0001 events env=production": 1,
		"beta0001 events env=production": 1,
	}
	if len(got) != len(want) {
		t.Fatalf("objects: got %v want %v", got, want)
	}
	for k, n := range want {
		if got[k] != n {
			t.Fatalf("objects: got %v want %v", got, want)
		}
	}
	if src.commits == 0 {
		t.Fatal("offsets never committed")
	}
}

func TestFailingDestinationDoesNotHoldOthersBack(t *testing.T) {
	up := &fakeUploader{fail: map[string]error{"bad00001": errors.New("AccessDenied: Access Denied")}}
	var reports sync.Map
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	src := &fakeSource{batches: [][]Record{
		{event("bad00001", "p"), event("good0001", "p")},
	}}
	e := &Exporter{
		Destinations: fakeDests{"bad00001": dest("bad00001", Events), "good0001": dest("good0001", Events)},
		Uploader:     up, Writer: "w", FlushInterval: time.Hour, Now: func() time.Time { return now },
		Report: func(tenant string, r Result) { reports.Store(tenant, r) },
	}
	run(t, e, src)
	if len(up.puts) != 1 || up.puts[0].tenant != "good0001" {
		t.Fatalf("the healthy destination must get its data: %+v", up.puts)
	}
	if src.commits == 0 {
		t.Fatal("a failing destination must not stop the commits")
	}
	r, _ := reports.Load("bad00001")
	if r == nil || r.(Result).Err == nil || !strings.Contains(r.(Result).Err.Error(), "AccessDenied") {
		t.Fatalf("failure not reported: %+v", r)
	}
	if g, _ := reports.Load("good0001"); g == nil || g.(Result).Err != nil || g.(Result).Objects != 1 {
		t.Fatalf("success not reported: %+v", g)
	}
	// The breaker is open: new records of the failing tenant are dropped
	// without an upload attempt, the others still flow.
	b := e.breakers["bad00001"]
	if b == nil || !b.open(now) {
		t.Fatal("breaker should be open")
	}
	up.fail = nil
	e.handle(context.Background(), event("bad00001", "p"))
	if len(e.buffers) != 0 {
		t.Fatal("records of a paused destination must not be buffered")
	}
	e.handle(context.Background(), event("good0001", "p"))
	if len(e.buffers) != 1 {
		t.Fatal("other tenants keep flowing")
	}
}

func TestBreakerBackoff(t *testing.T) {
	now := time.Unix(0, 0)
	var b breaker
	var got []time.Duration
	for range 7 {
		b.fail(now)
		got = append(got, b.openUntil.Sub(now))
	}
	want := []time.Duration{time.Minute, 2 * time.Minute, 4 * time.Minute, 8 * time.Minute, 15 * time.Minute, 15 * time.Minute, 15 * time.Minute}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("backoff %v, want %v", got, want)
		}
	}
}

func TestSizeAndMemoryBounds(t *testing.T) {
	up := &fakeUploader{}
	var recs []Record
	for range 50 {
		recs = append(recs, event("acme0001", "p"))
	}
	src := &fakeSource{batches: [][]Record{recs}}
	e := &Exporter{
		Destinations: fakeDests{"acme0001": dest("acme0001", AllSignals...)},
		Uploader:     up, Writer: "w", FlushInterval: time.Hour,
		MaxObjectBytes: 1000, // ~14 events per object
	}
	run(t, e, src)
	total := 0
	for _, p := range up.puts {
		total += len(p.lines)
	}
	if total != 50 || len(up.puts) < 3 {
		t.Fatalf("want 50 events in several objects, got %d in %d", total, len(up.puts))
	}
	keys := map[string]bool{}
	for _, p := range up.puts {
		if keys[p.key] {
			t.Fatalf("object name reused: %s", p.key)
		}
		keys[p.key] = true
	}
	if e.buffered.Load() != 0 {
		t.Fatalf("buffer accounting leaked: %d", e.buffered.Load())
	}
}

func TestPrivacyUnavailableNeverExportsUnmasked(t *testing.T) {
	up := &fakeUploader{}
	src := &fakeSource{batches: [][]Record{{event("acme0001", "p")}}}
	e := &Exporter{
		Destinations: fakeDests{"acme0001": dest("acme0001", Events)},
		Uploader:     up, Writer: "w", FlushInterval: time.Hour,
		Privacy: func(context.Context, string) (*privacy.Masker, error) { return nil, errors.New("redis down") },
	}
	run(t, e, src)
	if len(up.puts) != 0 {
		t.Fatal("a record whose policy is unknown must not be exported")
	}
}

func TestDisabledSinceBufferedIsNotUploaded(t *testing.T) {
	up := &fakeUploader{}
	dests := fakeDests{"acme0001": dest("acme0001", Events)}
	e := &Exporter{Destinations: dests, Uploader: up, Writer: "w", FlushInterval: time.Hour, Log: slogDiscard(), Source: &fakeSource{}}
	e.defaults()
	e.handle(context.Background(), event("acme0001", "p"))
	delete(dests, "acme0001")
	e.flushAndCommit(context.Background())
	if len(up.puts) != 0 {
		t.Fatal("a destination turned off must not receive buffered data")
	}
}
