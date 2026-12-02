package llm

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{
		"claude-sonnet-5-5":                   "claude-sonnet-5-5",
		"us.anthropic.claude-opus-4-5-v1:0":   "claude-opus-4-5",
		"anthropic.claude-3-5-haiku-20241022": "claude-3-5-haiku",
		"claude-opus-4-5@20251101":            "claude-opus-4-5",
		"gpt-4o-2024-08-06":                   "gpt-4o",
		"openai/gpt-4.1-mini":                 "gpt-4.1-mini",
		"models/gemini-2.5-flash":             "gemini-2.5-flash",
		"  GPT-5  ":                           "gpt-5",
		"global.anthropic.claude-haiku-5-5":   "claude-haiku-5-5",
		"claude-sonnet-4-20250514":            "claude-sonnet-4",
		"my-company/finetune-7b":              "my-company/finetune-7b",
	} {
		if got := Normalize(in); got != want {
			t.Errorf("Normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLookup(t *testing.T) {
	cat := NewCatalog(nil)
	for model, want := range map[string]string{
		"claude-opus-5-5":          "claude-opus-5-5",
		"claude-opus-5":            "claude-opus-5",
		"claude-opus-4-1-20250805": "claude-opus-4", // older 4.x Opus fall back to the 4 price
		"gpt-4o-mini":              "gpt-4o-mini",
		"gpt-4o-mini-2024-07-18":   "gpt-4o-mini",
		"gpt-4o":                   "gpt-4o",
		"gpt-5-nano":               "gpt-5-nano",
		"gemini-2.5-flash-lite":    "gemini-2.5-flash-lite",
		"us.anthropic.claude-sonnet-4-5-20250929-v1:0": "claude-sonnet-4",
	} {
		p, ok := cat.Lookup(model)
		if !ok || p.Model != want {
			t.Errorf("Lookup(%q) = %q %v, want %q", model, p.Model, ok, want)
		}
	}
	for _, model := range []string{"", "gpt-4oo", "llama-3-70b", "claude"} {
		if p, ok := cat.Lookup(model); ok {
			t.Errorf("Lookup(%q) must be unpriced, got %q", model, p.Model)
		}
	}
	// The account's entries win, even less specific ones.
	cat = NewCatalog([]Price{{Model: "claude", Input: 1, Output: 1}, {Model: "llama-3-70b", Input: 0.5, Output: 0.5}})
	if p, ok := cat.Lookup("claude-opus-5-5"); !ok || p.Model != "claude" || !p.Custom {
		t.Fatalf("custom prefix must win: %+v", p)
	}
	if p, ok := cat.Lookup("llama-3-70b-instruct"); !ok || p.Input != 0.5 {
		t.Fatalf("custom model: %+v %v", p, ok)
	}
	if n := len(cat.Entries()); n != len(Builtin)+2 {
		t.Fatalf("entries: %d", n)
	}
	// An entry with a list price's key replaces it and says so (the portal offers "back to the list price").
	listed := Builtin[0].Model
	for _, p := range NewCatalog([]Price{{Model: listed, Input: 9, Output: 9}, {Model: "self-hosted-x", Input: 1, Output: 1}}).Entries() {
		switch {
		case p.Model == listed && p.Custom && !p.ReplacesList:
			t.Errorf("%s replaces a list price", listed)
		case p.Model == listed && !p.Custom:
			t.Errorf("%s list entry must be left out while replaced", listed)
		case p.Model == "self-hosted-x" && p.ReplacesList:
			t.Errorf("self-hosted-x replaces nothing")
		}
	}
}

func TestCost(t *testing.T) {
	opus, _ := NewCatalog(nil).Lookup("claude-opus-5-5")
	// 1M input of which 400k cache reads and 100k cache writes, 100k output.
	got := opus.Cost(Tokens{Input: 1e6, Output: 1e5, CacheRead: 4e5, CacheWrite: 1e5})
	want := (5e5*4 + 4e5*0.4 + 1e5*5 + 1e5*20) / 1e6
	if !near(got, want) {
		t.Fatalf("cost %v, want %v", got, want)
	}
	// Without cache prices, cached tokens cost the input price.
	p := Price{Input: 2, Output: 6}
	if got := p.Cost(Tokens{Input: 1e6, CacheRead: 5e5, Output: 1e6}); !near(got, 8) {
		t.Fatalf("cost %v", got)
	}
	// Bad data (cache bigger than input) never makes a negative cost.
	if got := p.Cost(Tokens{Input: 10, CacheRead: 100}); got < 0 {
		t.Fatalf("negative cost %v", got)
	}
}

func TestQueriesQuoteValues(t *testing.T) {
	f := Filter{Env: "prod", Service: `evil" | delete`, Model: "gpt-5"}
	base := f.Base()
	if !strings.Contains(base, `"resource_attr:service.name":="evil\" | delete"`) {
		t.Fatalf("service not quoted: %s", base)
	}
	if strings.Count(BreakdownQuery(f, ""), "| stats") != 1 {
		t.Fatalf("an injected pipe escaped the quotes")
	}
	q := RunCostQuery(Filter{}, []string{"8811c597344255334fdec92bf821bc3d", `x") | delete`})
	if strings.Contains(q, "delete") || !strings.Contains(q, `trace_id:in("8811c597344255334fdec92bf821bc3d")`) {
		t.Fatalf("trace ids not validated: %s", q)
	}
	if !ValidAttribution("span_attr:app.team") || !ValidAttribution("") || ValidAttribution("app.team") || ValidAttribution(`span_attr:a" | x`) {
		t.Fatal("attribution validation")
	}
}

// Several environments are one in() filter; one keeps the exact match.
func TestFilterEnvironmentList(t *testing.T) {
	if b := (Filter{Envs: []string{"production", "staging"}}).Base(); !strings.Contains(b, `"resource_attr:deployment.environment.name":in("production","staging")`) {
		t.Fatalf("list: %s", b)
	}
	if b := (Filter{Envs: []string{"production"}}).Base(); !strings.Contains(b, `"resource_attr:deployment.environment.name":="production"`) {
		t.Fatalf("one: %s", b)
	}
	if b := (Filter{Env: "production"}).Base(); !strings.Contains(b, `"resource_attr:deployment.environment.name":="production"`) {
		t.Fatalf("single Env: %s", b)
	}
	if b := (Filter{Envs: []string{`a") | delete`, "b"}}).Base(); !strings.HasSuffix(b, `:in("a\") | delete","b")`) {
		t.Fatalf("an unvalidated name escaped its quotes: %s", b)
	}
	if b := (Filter{}).Base(); strings.Contains(b, "deployment.environment.name") {
		t.Fatalf("no env: %s", b)
	}
}

// row builds a breakdown row: t0 input, t2 output, t4 cache read.
func row(svc, op, model, team string, calls, errs, in, out, read float64) Row {
	r := Row{fService: svc, fOperation: op, fRespModel: model, "calls": ftoa(calls), "errors": ftoa(errs), "dur_ns": ftoa(calls * 1e9),
		"t0": ftoa(in), "t1": "NaN", "t2": ftoa(out), "t3": "NaN", "t4": ftoa(read), "t5": "NaN", "t6": "NaN", "t7": "NaN", "t8": "NaN"}
	if team != "" {
		r["span_attr:app.team"] = team
	}
	return r
}

func ftoa(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

func TestOverview(t *testing.T) {
	cat := NewCatalog(nil)
	rows := []Row{
		row("support-bot", "chat", "claude-opus-5-5", "support", 100, 5, 200000, 10000, 0),
		row("support-bot", "chat", "gpt-4o-mini", "support", 50, 0, 50000, 5000, 0),
		row("search", "embeddings", "my-embedder", "search", 30, 0, 9000, 0, 0),
	}
	rows[0]["content"] = "12"
	ov := BuildOverview(cat, rows, nil, Row{"p50": "1000000000", "p95": "3000000000"}, "span_attr:app.team", time.Hour)
	if ov.Totals.Calls != 180 || ov.Totals.Errors != 5 || ov.Totals.Unpriced != 30 {
		t.Fatalf("totals %+v", ov.Totals)
	}
	opus := (200000*4.0 + 10000*20) / 1e6
	mini := (50000*0.15 + 5000*0.6) / 1e6
	if !near(ov.Totals.CostUSD, opus+mini) {
		t.Fatalf("cost %v want %v", ov.Totals.CostUSD, opus+mini)
	}
	if ov.Models[0].Key != "claude-opus-5-5" || ov.Models[0].Provider != "anthropic" {
		t.Fatalf("models sorted by cost: %+v", ov.Models[0])
	}
	if len(ov.Unpriced) != 1 || ov.Unpriced[0] != "my-embedder" {
		t.Fatalf("unpriced %v", ov.Unpriced)
	}
	if len(ov.Attribution) != 2 || ov.Attribution[0].Key != "support" {
		t.Fatalf("attribution %+v", ov.Attribution)
	}
	if len(ov.Content) != 1 || ov.Content[0].Service != "support-bot" || ov.Content[0].Spans != 12 || ov.Content[0].Calls != 150 {
		t.Fatalf("content %+v", ov.Content)
	}
	if ov.Totals.P95Ms != 3000 || ov.Totals.AvgMs != 1000 {
		t.Fatalf("latency %+v", ov.Totals)
	}
	// Opus answering 100 short calls an hour: a smaller model is advised,
	// and prompts of 2000 tokens are below the caching threshold.
	if len(ov.Advice) != 1 || ov.Advice[0].Kind != "downgrade" || ov.Advice[0].Suggested != "claude-sonnet-5-5" {
		t.Fatalf("advice %+v", ov.Advice)
	}
	sonnet := (200000*2.0 + 10000*10) / 1e6
	if want := (opus - sonnet) * 24 * 30; !near(ov.Advice[0].SavingsUSD30d, want) {
		t.Fatalf("savings %v want %v", ov.Advice[0].SavingsUSD30d, want)
	}
}

func TestCacheAdvice(t *testing.T) {
	rows := []Row{row("rag", "chat", "claude-sonnet-5-5", "", 100, 0, 100*20000, 100*800, 0)}
	ov := BuildOverview(NewCatalog(nil), rows, nil, nil, "", 24*time.Hour)
	if len(ov.Advice) != 1 || ov.Advice[0].Kind != "cache" {
		t.Fatalf("advice %+v", ov.Advice)
	}
	// Well cached prompts get no advice.
	rows = []Row{row("rag", "chat", "claude-sonnet-5-5", "", 100, 0, 100*20000, 100*800, 100*15000)}
	if ov := BuildOverview(NewCatalog(nil), rows, nil, nil, "", 24*time.Hour); len(ov.Advice) != 0 {
		t.Fatalf("advice %+v", ov.Advice)
	}
}

func TestTimeline(t *testing.T) {
	r1 := row("a", "chat", "gpt-5", "", 10, 1, 1e6, 0, 0)
	r1["_time"] = "2026-11-08T10:00:00Z"
	r2 := row("a", "chat", "gpt-5", "", 5, 0, 1e6, 0, 0)
	r2["_time"] = "2026-11-08T10:01:00Z"
	tl := BuildTimeline(NewCatalog(nil), []Row{r2, r1}, time.Minute)
	if tl.StepS != 60 || len(tl.Cost) != 1 || len(tl.Cost[0].Points) != 2 || !near(tl.Cost[0].Points[0][1], 1.25) {
		t.Fatalf("timeline %+v", tl)
	}
	if tl.Calls[0].Points[0][1] != 10 || tl.Calls[1].Points[0][1] != 1 {
		t.Fatalf("calls %+v", tl.Calls)
	}
}

func TestRuns(t *testing.T) {
	run := func(id string, calls, tools float64) Row {
		r := row("agent", "", "", "", calls, 0, 1000, 100, 0)
		r["trace_id"], r["tools"], r["start"], r["longest"] = id, ftoa(tools), "2026-11-08T10:00:00Z", "2000000000"
		r["llm_calls"] = ftoa(calls - tools)
		return r
	}
	a, b := strings.Repeat("a", 32), strings.Repeat("b", 32)
	cost := row("", "", "claude-haiku-5-5", "", 1, 0, 1e6, 0, 0)
	cost["trace_id"] = b
	loop := Row{"trace_id": a, fTool: "web_search", "n": "14"}
	rep := BuildRuns(NewCatalog(nil), []Row{run(a, 40, 14)}, []Row{run(b, 3, 0), run(a, 40, 14)}, []Row{cost}, []Row{loop}, 5, 25, 50)
	if len(rep.Runs) != 2 || rep.Runs[0].TraceID != b || !near(rep.Runs[0].CostUSD, 0.1) {
		t.Fatalf("runs %+v", rep.Runs)
	}
	ra := rep.Runs[1]
	if len(ra.Flags) != 2 || rep.Runaway != 1 || ra.LongestMs != 2000 {
		t.Fatalf("flags %+v runaway %d", ra, rep.Runaway)
	}
}

// A run belongs to the service with the invoke_agent span, not to the
// service of the trace whose name sorts last.
func TestRunServiceIsTheAgentsService(t *testing.T) {
	id := strings.Repeat("c", 32)
	r := Row{"trace_id": id, "service": "t20-retriever", "agent_service": "t20-api", "llm_calls": "2"}
	plain := Row{"trace_id": strings.Repeat("d", 32), "service": "t20-ingestor", "llm_calls": "1"}
	rep := BuildRuns(NewCatalog(nil), []Row{r, plain}, nil, nil, nil, 5, 25, 50)
	got := map[string]string{}
	for _, run := range rep.Runs {
		got[run.TraceID] = run.Service
	}
	if got[id] != "t20-api" || got[plain["trace_id"]] != "t20-ingestor" {
		t.Fatalf("services %v", got)
	}
	if q := RunsQuery(Filter{}, "tok", 10); !strings.Contains(q, ":=invoke_agent) agent_service") {
		t.Fatalf("query %s", q)
	}
}

func TestSettingsValidate(t *testing.T) {
	ok := DefaultSettings
	ok.Attribution = "resource_attr:team"
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, s := range []Settings{
		{Attribution: "team", LoopToolCalls: 5, RunawayCalls: 25},
		{MonthlyBudget: -1, LoopToolCalls: 5, RunawayCalls: 25},
		{MonthlyBudget: math.NaN(), LoopToolCalls: 5, RunawayCalls: 25},
		{LoopToolCalls: 1, RunawayCalls: 25},
		{LoopToolCalls: 5, RunawayCalls: 1},
	} {
		if err := s.Validate(); err == nil {
			t.Errorf("must fail: %+v", s)
		}
	}
	neg := -1.0
	for _, p := range []Price{{Model: ""}, {Model: "a b"}, {Model: "x", Input: -1}, {Model: "x", CacheRead: &neg}, {Model: "x", Output: math.Inf(1)}} {
		if err := ValidatePrice(&p); err == nil {
			t.Errorf("must fail: %+v", p)
		}
	}
	p := Price{Model: "  My-Model ", Input: 1, Output: 2, Cheaper: "x"}
	if err := ValidatePrice(&p); err != nil || p.Model != "my-model" || p.Cheaper != "" || !p.Custom {
		t.Fatalf("%v %+v", err, p)
	}
}

func TestClient(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		got = r.Form.Get("query")
		if strings.Contains(got, "broad") {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte("cannot execute query: it requires more than 25MB of memory"))
			return
		}
		_, _ = w.Write([]byte("{\"calls\":\"3\",\"t0\":\"NaN\"}\n{\"calls\":\"4\"}\n"))
	}))
	defer srv.Close()
	c := &Client{HTTP: srv.Client(), URL: func(string) string { return srv.URL }}
	rows, err := c.Query(context.Background(), "t1", "* | stats count() calls", time.Now().Add(-time.Hour), time.Now(), 1)
	if err != nil || len(rows) != 1 || num(rows[0], "calls") != 3 || num(rows[0], "t0") != 0 {
		t.Fatalf("%v %v", rows, err)
	}
	if _, err := c.Query(context.Background(), "t1", "broad", time.Now(), time.Now(), 0); !errors.Is(err, ErrTooBroad) {
		t.Fatalf("err %v", err)
	}
}
