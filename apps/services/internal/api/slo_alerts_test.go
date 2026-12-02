package api

import (
	"strings"
	"testing"
	"time"
)

// An slo rule's value is the worst min(long, short) burn over its threshold
// among the alerts of its severity: 1 exactly when evaluateSLO fires one.
func TestSLORuleResult(t *testing.T) {
	st := SLOStatus{State: sloBreaching, Alerts: []SLOAlert{
		{Name: "page_fast", Severity: "page", LongWindow: "1h", ShortWindow: "5m", Threshold: 14.4, LongBurn: 28.8, ShortBurn: 20},
		{Name: "page_slow", Severity: "page", LongWindow: "6h", ShortWindow: "30m", Threshold: 6, LongBurn: 3, ShortBurn: 30},
		{Name: "ticket_fast", Severity: "ticket", LongWindow: "1d", ShortWindow: "2h", Threshold: 3, LongBurn: 1.5, ShortBurn: 0.75},
		{Name: "ticket_slow", Severity: "ticket", LongWindow: "3d", ShortWindow: "6h", Threshold: 1, LongBurn: 0.4, ShortBurn: 0.2},
	}}
	page := sloRuleResult(st, "page")
	if !page.HasData || page.Err != nil || !near(page.Value, 20/14.4) {
		t.Fatalf("page: %+v", page)
	}
	if !strings.Contains(page.Message, "page_fast") || !strings.Contains(page.Message, "over 1h") || !strings.Contains(page.Message, "fires at 14.4") {
		t.Fatalf("page message: %q", page.Message)
	}
	ticket := sloRuleResult(st, "ticket")
	if !ticket.HasData || !near(ticket.Value, 0.25) || !strings.Contains(ticket.Message, "ticket_fast") {
		t.Fatalf("ticket: %+v", ticket)
	}
	if r := sloRuleResult(SLOStatus{State: sloNoData, Alerts: st.Alerts}, "page"); r.HasData || r.Err != nil {
		t.Fatalf("no traffic is no data: %+v", r)
	}
	if r := sloRuleResult(st, "latency"); r.Err == nil {
		t.Fatal("unknown metric is an error")
	}
}

// End to end over evaluateSLO: a fast burn of a 99.9% SLO fires page and the
// ratio crosses 1 exactly when the page alert fires.
func TestSLORuleResultFollowsEvaluateSLO(t *testing.T) {
	end := time.Date(2026, 11, 22, 12, 0, 0, 0, time.UTC)
	minutes := make([]sloCounts, 3*24*60)
	for i := range minutes {
		minutes[i] = sloCounts{Total: 100}
	}
	for i := len(minutes) - 60; i < len(minutes); i++ {
		minutes[i].Bad = 5 // 5% errors for the last hour: burn 50 on 99.9%
	}
	in := sloInput{Objective: 0.999, WindowDays: 30, WindowEnd: end, Windows: windowsAt(minutes, len(minutes), 30)}
	since := end.Add(-72 * time.Hour)
	in.DataSince = &since
	st := evaluateSLO(in)
	page := sloRuleResult(st, "page")
	fired := false
	for _, a := range st.Alerts {
		if a.Severity == "page" && a.Firing {
			fired = true
		}
	}
	if !fired || page.Value < 1 {
		t.Fatalf("fast burn: fired %v, value %v", fired, page.Value)
	}
	for i := range minutes {
		minutes[i].Bad = 0
	}
	in.Windows = windowsAt(minutes, len(minutes), 30)
	if r := sloRuleResult(evaluateSLO(in), "page"); !r.HasData || r.Value != 0 {
		t.Fatalf("no burn: %+v", r)
	}
}
