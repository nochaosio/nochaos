package alerts

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"
)

func TestDefaultNotifyOn(t *testing.T) {
	for k, want := range map[Kind][]string{
		KindAPM: {"firing", "nodata"}, KindHeartbeat: {"firing", "nodata"}, KindProbe: {"firing", "nodata"},
		KindMetrics: {"firing"}, KindLogs: {"firing"}, KindEvents: {"firing"}, KindRUM: {"firing"}, KindLLM: {"firing"}, KindSLO: {"firing"},
	} {
		if got := DefaultNotifyOn(k); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v, want %v", k, got, want)
		}
	}
	r := base()
	if !r.Notifies("firing") || !r.Notifies("nodata") || r.Notifies("error") {
		t.Fatal("apm default: firing and nodata")
	}
	r.NotifyOn = []string{"error"}
	if r.Notifies("firing") || !r.Notifies("error") {
		t.Fatal("explicit notify_on wins over the default")
	}
}

func TestValidateNotifyOptions(t *testing.T) {
	r := base()
	r.NotifyOn = []string{"error", "firing", "error"}
	r.ChannelIDs = []string{" 0B6E0D3C-4A1F-4E9B-9D3A-1C2B3D4E5F60 ", "0b6e0d3c-4a1f-4e9b-9d3a-1c2b3d4e5f60"}
	r.RenotifyEveryS = 3600
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(r.NotifyOn, []string{"firing", "error"}) {
		t.Fatalf("canonical order without duplicates: %v", r.NotifyOn)
	}
	if !reflect.DeepEqual(r.ChannelIDs, []string{"0b6e0d3c-4a1f-4e9b-9d3a-1c2b3d4e5f60"}) {
		t.Fatalf("channel ids normalized and deduplicated: %v", r.ChannelIDs)
	}
	empty := base()
	empty.ChannelIDs = []string{}
	if err := empty.Validate(); err != nil || empty.ChannelIDs != nil || empty.NotifyOn != nil {
		t.Fatalf("no channels = every channel (nil), no notify_on stays nil (kind default): %v %v %v", err, empty.ChannelIDs, empty.NotifyOn)
	}
	many := make([]string, MaxRuleChannels+1)
	for i := range many {
		many[i] = "0b6e0d3c-4a1f-4e9b-9d3a-1c2b3d4e5f60"
	}
	for name, mutate := range map[string]func(*Rule){
		"empty notify_on":   func(r *Rule) { r.NotifyOn = []string{} },
		"unknown state":     func(r *Rule) { r.NotifyOn = []string{"pending"} },
		"renotify too soon": func(r *Rule) { r.RenotifyEveryS = 600 },
		"renotify too late": func(r *Rule) { r.RenotifyEveryS = MaxRenotify + 1 },
		"negative renotify": func(r *Rule) { r.RenotifyEveryS = -1 },
		"bad channel id":    func(r *Rule) { r.ChannelIDs = []string{"slack"} },
		"too many channels": func(r *Rule) { r.ChannelIDs = many },
	} {
		r := base()
		mutate(&r)
		if err := r.Validate(); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
}

func TestValidateSLO(t *testing.T) {
	r := Rule{Name: "checkout SLO", Kind: KindSLO, Op: "<", Threshold: 42, Severity: "critical",
		Config: Config{SLO: "0123456789abcdef", Metric: "page", Service: "leftover", Query: "x"}}
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}
	if r.Op != ">=" || r.Threshold != 1 || r.WindowS != 300 {
		t.Fatalf("slo comparison is fixed: %s %v window %d", r.Op, r.Threshold, r.WindowS)
	}
	if r.Config.Service != "" || r.Config.Query != "" || r.Config.SLO == "" {
		t.Fatalf("other kinds' fields are cleared: %+v", r.Config)
	}
	for name, cfg := range map[string]Config{
		"no slo":     {Metric: "page"},
		"bad slo id": {SLO: "../etc", Metric: "page"},
		"bad metric": {SLO: "0123456789abcdef", Metric: "error_rate"},
	} {
		r := Rule{Name: "x", Kind: KindSLO, WindowS: 300, Severity: "warning", Config: cfg}
		if err := r.Validate(); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
	other := base()
	other.Config.SLO = "0123456789abcdef"
	if err := other.Validate(); err != nil || other.Config.SLO != "" {
		t.Fatalf("an apm rule drops config.slo: %v %q", err, other.Config.SLO)
	}
	if !ValidSLOID("0123456789abcdef") || ValidSLOID("0123") {
		t.Fatal("ValidSLOID")
	}
}

func TestNotification(t *testing.T) {
	t0 := time.Date(2026, 11, 22, 10, 0, 0, 0, time.UTC)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	st := func(s State, since, eval int, notified *time.Time) *Status {
		return &Status{State: s, Since: at(since), LastEval: at(eval), LastNotifiedAt: notified}
	}
	ptr := func(t time.Time) *time.Time { return &t }
	apm := base() // firing + nodata by default
	logs := base()
	logs.Kind = KindLogs // firing only
	withErr := base()
	withErr.NotifyOn = []string{"firing", "error"}
	reminder := base()
	reminder.RenotifyEveryS = 3600
	noFiring := base()
	noFiring.NotifyOn = []string{"nodata"}
	noFiring.RenotifyEveryS = 3600

	cases := []struct {
		name string
		r    Rule
		prev *Status
		next Status
		want string
	}{
		{"ok to firing", apm, st(OK, 0, 1, nil), *st(Firing, 2, 2, nil), "firing"},
		{"first evaluation firing", apm, nil, *st(Firing, 0, 0, nil), "firing"},
		{"pending to firing", apm, st(Pending, 0, 2, nil), *st(Firing, 3, 3, nil), "firing"},
		{"firing not wanted", noFiring, st(OK, 0, 1, nil), *st(Firing, 2, 2, nil), ""},
		{"ok to pending", apm, st(OK, 0, 1, nil), *st(Pending, 2, 2, nil), ""},
		{"firing to ok", apm, st(Firing, 0, 5, ptr(at(0))), *st(OK, 6, 6, nil), "resolved"},
		{"firing to ok, firing before 042 (never recorded)", apm, st(Firing, 0, 5, nil), *st(OK, 6, 6, nil), "resolved"},
		{"firing to ok without firing notifications", noFiring, st(Firing, 0, 5, nil), *st(OK, 6, 6, nil), ""},
		{"pending to ok", apm, st(Pending, 0, 1, nil), *st(OK, 2, 2, nil), ""},
		{"ok to nodata", apm, st(OK, 0, 5, nil), *st(NoData, 6, 6, nil), "nodata"},
		{"pending to nodata", apm, st(Pending, 0, 5, nil), *st(NoData, 6, 6, nil), "nodata"},
		{"nodata on the first evaluation", apm, nil, *st(NoData, 0, 0, nil), ""},
		{"error to nodata", apm, st(Error, 0, 5, nil), *st(NoData, 6, 6, nil), ""},
		{"nodata not wanted", logs, st(OK, 0, 5, nil), *st(NoData, 6, 6, nil), ""},
		{"nodata stays", apm, st(NoData, 0, 5, ptr(at(0))), *st(NoData, 0, 6, ptr(at(0))), ""},
		{"notified nodata back to ok", apm, st(NoData, 0, 5, ptr(at(0))), *st(OK, 6, 6, nil), "resolved"},
		{"notified nodata, pending, ok", apm, st(Pending, 5, 6, ptr(at(0))), *st(OK, 7, 7, nil), "resolved"},
		{"silent nodata back to ok", apm, st(NoData, 0, 5, nil), *st(OK, 6, 6, nil), ""},
		{"error not wanted", apm, st(OK, 0, 5, nil), *st(Error, 6, 6, nil), ""},
		{"error wanted", withErr, st(OK, 0, 5, nil), *st(Error, 6, 6, nil), "error"},
		{"error on the first evaluation", withErr, nil, *st(Error, 0, 0, nil), "error"},
		{"notified error back to ok", withErr, st(Error, 0, 5, ptr(at(0))), *st(OK, 6, 6, nil), "resolved"},
		{"still firing without reminders", apm, st(Firing, 0, 500, ptr(at(0))), *st(Firing, 0, 501, ptr(at(0))), ""},
		{"still firing, reminder not due", reminder, st(Firing, 0, 58, ptr(at(0))), *st(Firing, 0, 59, ptr(at(0))), ""},
		{"still firing, reminder due", reminder, st(Firing, 0, 59, ptr(at(0))), *st(Firing, 0, 60, ptr(at(0))), "still_firing"},
		{"reminder counts from the last one", reminder, st(Firing, 0, 100, ptr(at(60))), *st(Firing, 0, 119, ptr(at(60))), ""},
		{"second reminder", reminder, st(Firing, 0, 119, ptr(at(60))), *st(Firing, 0, 120, ptr(at(60))), "still_firing"},
		{"reminder for a rule firing before 042 counts from since", reminder, st(Firing, 0, 70, nil), *st(Firing, 0, 71, nil), "still_firing"},
		{"no reminder without firing notifications", noFiring, st(Firing, 0, 70, nil), *st(Firing, 0, 71, nil), ""},
		{"ok stays", reminder, st(OK, 0, 70, nil), *st(OK, 0, 71, nil), ""},
	}
	for _, tc := range cases {
		if got := Notification(&tc.r, tc.prev, tc.next); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestNextKeepsTheResultMessage(t *testing.T) {
	r := Rule{Kind: KindSLO, Op: ">=", Threshold: 1}
	now := time.Now()
	s := Next(&r, Status{State: OK}, Result{Value: 1.5, HasData: true, Message: "burning"}, now)
	if s.State != Firing || s.Message != "burning" {
		t.Fatalf("%+v", s)
	}
	s = Next(&r, s, Result{Value: 0.2, HasData: true}, now.Add(time.Minute))
	if s.State != OK || s.Message != "" {
		t.Fatalf("the message belongs to one evaluation: %+v", s)
	}
}

func TestEventOf(t *testing.T) {
	now := time.Date(2026, 11, 22, 12, 0, 0, 0, time.UTC)
	since := now.Add(-2 * time.Hour)
	v := 0.3
	r := base()
	r.ID = "0b6e0d3c-4a1f-4e9b-9d3a-1c2b3d4e5f60"
	next := Status{State: Firing, Since: since, LastEval: now, Value: &v, Message: "m"}
	e := eventOf(&r, TransitionStillFiring, next)
	if e.Transition != "still_firing" || e.Since == nil || !e.Since.Equal(since) || e.Value == nil || e.WindowS != 300 || !e.At.Equal(now) {
		t.Fatalf("%+v", e)
	}
	if e := eventOf(&r, TransitionFiring, next); e.Since != nil {
		t.Fatal("since is only for reminders")
	}
	if e := eventOf(&r, TransitionNoData, next); e.Value != nil {
		t.Fatal("no stale value on nodata")
	}
	if e := eventOf(&r, TransitionError, next); e.Value != nil {
		t.Fatal("no stale value on error")
	}
	r.Kind = KindSLO
	if e := eventOf(&r, TransitionFiring, next); e.WindowS != 0 {
		t.Fatal("slo rules have no window of their own in the message")
	}
}

type fakeSLO struct {
	tenant, id, metric string
	res                Result
}

func (f *fakeSLO) EvaluateSLO(_ context.Context, tenant, id, metric string) Result {
	f.tenant, f.id, f.metric = tenant, id, metric
	return f.res
}

func TestEvaluateSLO(t *testing.T) {
	r := Rule{ID: "0b6e0d3c-4a1f-4e9b-9d3a-1c2b3d4e5f60", TenantID: "t1", Kind: KindSLO, Op: ">=", Threshold: 1,
		Config: Config{SLO: "0123456789abcdef", Metric: "ticket"}}
	if res := (&Evaluator{}).Evaluate(context.Background(), &r); res.Err == nil {
		t.Fatal("without a source slo rules are an error")
	}
	f := &fakeSLO{res: Result{Value: 2, HasData: true, Message: "x"}}
	res := (&Evaluator{SLO: f}).Evaluate(context.Background(), &r)
	if res.Value != 2 || !res.HasData || res.Message != "x" || f.tenant != "t1" || f.id != "0123456789abcdef" || f.metric != "ticket" {
		t.Fatalf("%+v %+v", res, f)
	}
	f.res = Result{Err: errors.New("gone")}
	if res := (&Evaluator{SLO: f}).Evaluate(context.Background(), &r); res.Err == nil {
		t.Fatal("source errors pass through")
	}
}

func TestShowDefaults(t *testing.T) {
	r := Rule{Kind: KindProbe}
	r.ShowDefaults()
	if !reflect.DeepEqual(r.NotifyOn, []string{"firing", "nodata"}) || r.ChannelIDs == nil || len(r.ChannelIDs) != 0 {
		t.Fatalf("%+v", r)
	}
	r = Rule{Kind: KindLogs, NotifyOn: []string{"error"}, ChannelIDs: []string{"a"}}
	r.ShowDefaults()
	if !reflect.DeepEqual(r.NotifyOn, []string{"error"}) || len(r.ChannelIDs) != 1 {
		t.Fatalf("explicit values stay: %+v", r)
	}
}
