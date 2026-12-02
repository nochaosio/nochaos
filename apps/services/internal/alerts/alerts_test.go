package alerts

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func base() Rule {
	return Rule{Name: "payment errors", Kind: KindAPM, Op: ">", Threshold: 0.05, WindowS: 300, ForS: 120, Severity: "critical",
		Config: Config{Service: "payment", Metric: "error_rate"}}
}

func TestValidate(t *testing.T) {
	ok := base()
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(*Rule){
		"empty name":       func(r *Rule) { r.Name = " " },
		"bad op":           func(r *Rule) { r.Op = "!=" },
		"nan":              func(r *Rule) { r.Threshold = nan() },
		"short window":     func(r *Rule) { r.WindowS = 10 },
		"long for":         func(r *Rule) { r.ForS = 99999 },
		"bad severity":     func(r *Rule) { r.Severity = "page" },
		"bad env":          func(r *Rule) { r.Environment = "Prod Env" },
		"quote in service": func(r *Rule) { r.Config.Service = `pay"}` },
		"bad metric":       func(r *Rule) { r.Config.Metric = "cpu" },
		"unknown kind":     func(r *Rule) { r.Kind = "sql" },
		"empty promql":     func(r *Rule) { r.Kind = KindMetrics; r.Config.Query = "" },
		"huge logsql":      func(r *Rule) { r.Kind = KindLogs; r.Config.Query = strings.Repeat("x", MaxQueryLen+1) },
	}
	for name, mutate := range cases {
		r := base()
		mutate(&r)
		if err := r.Validate(); err == nil {
			t.Errorf("%s: expected validation error", name)
		}
	}
	r := base()
	r.Kind, r.Config = KindMetrics, Config{Query: " up ", Service: "leftover"}
	if err := r.Validate(); err != nil || r.Config.Query != "up" || r.Config.Service != "" {
		t.Errorf("metrics rule should be trimmed and cleaned: %+v %v", r.Config, err)
	}
}

func TestValidateHeartbeat(t *testing.T) {
	hb := base()
	hb.Kind, hb.Op, hb.Threshold = KindHeartbeat, "", 0
	hb.Config = Config{Heartbeat: "nightly-backup", Service: "leftover"}
	if err := hb.Validate(); err != nil {
		t.Fatal(err)
	}
	// The comparison is derived: silence in seconds greater than the window.
	if hb.Op != ">" || hb.Threshold != float64(hb.WindowS) || hb.Config.Service != "" || hb.Config.Heartbeat != "nightly-backup" {
		t.Fatalf("heartbeat rule not normalized: %+v", hb)
	}
	for name, slug := range map[string]string{"empty": "", "uppercase": "Nightly", "space": "a b", "huge": strings.Repeat("a", 65), "leading dash": "-x"} {
		r := base()
		r.Kind, r.Config = KindHeartbeat, Config{Heartbeat: slug}
		if err := r.Validate(); err == nil {
			t.Errorf("%s slug accepted", name)
		}
	}
}

func nan() float64 { var z float64; return z / z }

func TestStateMachine(t *testing.T) {
	r := base()
	t0 := time.Unix(1_700_000_000, 0)
	st := Status{State: OK, Since: t0}
	breach := Result{Value: 0.2, HasData: true}
	calm := Result{Value: 0.01, HasData: true}

	st = Next(&r, st, breach, t0.Add(30*time.Second))
	if st.State != Pending {
		t.Fatalf("first breach -> pending, got %s", st.State)
	}
	st = Next(&r, st, breach, t0.Add(90*time.Second))
	if st.State != Pending {
		t.Fatalf("breach shorter than for -> still pending, got %s", st.State)
	}
	st = Next(&r, st, breach, t0.Add(160*time.Second))
	if st.State != Firing {
		t.Fatalf("breach for >= 120 s -> firing, got %s", st.State)
	}
	if got := Next(&r, st, Result{HasData: false}, t0.Add(200*time.Second)); got.State != Firing {
		t.Fatalf("no data must not resolve a firing alert, got %s", got.State)
	}
	if got := Next(&r, st, Result{Err: errors.New("timeout")}, t0.Add(200*time.Second)); got.State != Error || got.Message != "timeout" {
		t.Fatalf("query error -> error state, got %+v", got)
	}
	st = Next(&r, st, calm, t0.Add(220*time.Second))
	if st.State != OK || !st.Since.Equal(t0.Add(220*time.Second)) {
		t.Fatalf("recovery -> ok with new since, got %+v", st)
	}
	r.ForS = 0
	if got := Next(&r, Status{State: OK}, breach, t0); got.State != Firing {
		t.Fatalf("for=0 fires immediately, got %s", got.State)
	}
	if got := Next(&r, Status{State: OK}, Result{HasData: false}, t0); got.State != NoData {
		t.Fatalf("no data from ok -> nodata, got %s", got.State)
	}
}

func TestBreached(t *testing.T) {
	r := base()
	for op, want := range map[string][2]bool{">": {true, false}, ">=": {true, true}, "<": {false, false}, "<=": {false, true}} {
		r.Op = op
		if r.Breached(0.06) != want[0] || r.Breached(0.05) != want[1] {
			t.Errorf("op %s wrong", op)
		}
	}
}

func TestValidateQueries(t *testing.T) {
	for _, tc := range []struct {
		kind Kind
		q    string
		ok   bool
	}{
		{KindLogs, "level:error", true},
		{KindLogs, "error | delete", false},
		{KindMetrics, "sum(rate(x[5m])) by (job)", true},
		{KindMetrics, "up\x00", false},
		{KindMetrics, "sum(\n up)", true},
	} {
		r := base()
		r.Kind, r.Config = tc.kind, Config{Query: tc.q}
		err := r.Validate()
		if (err == nil) != tc.ok {
			t.Errorf("%s %q: err=%v", tc.kind, tc.q, err)
		}
		var v ValidationError
		if err != nil && !errors.As(err, &v) {
			t.Errorf("validation errors must be typed: %T", err)
		}
	}
}
