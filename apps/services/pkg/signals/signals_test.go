package signals

import "testing"

// The contract other modules rely on: these values are stored in Redis,
// PostgreSQL and the portal's JSON, so they never change.
func TestValuesAreStable(t *testing.T) {
	want := []string{"metrics", "traces", "logs", "events", "sessions"}
	if len(All) != len(want) {
		t.Fatalf("All = %v", All)
	}
	for i, s := range All {
		if string(s) != want[i] {
			t.Errorf("All[%d] = %q, want %q", i, s, want[i])
		}
	}
	if Personal != "personal" || Company != "company" || DefaultEnvironment != "production" {
		t.Error("account kinds or the default environment changed")
	}
}

func TestFromPath(t *testing.T) {
	for path, want := range map[string]Signal{
		"/v1/traces":  Traces,
		"/v1/metrics": Metrics,
		"/v1/logs":    Logs,
		"/v1/events":  Events,
		"/opentelemetry.proto.collector.trace.v1.TraceService/Export":     Traces,
		"/opentelemetry.proto.collector.metrics.v1.MetricsService/Export": Metrics,
		"/opentelemetry.proto.collector.logs.v1.LogsService/Export":       Logs,
		"/v1/rum/events": Sessions,
		"/v1/rum/health": Sessions,
	} {
		if got, ok := FromPath(path); !ok || got != want {
			t.Errorf("FromPath(%q) = %q, %v; want %q", path, got, ok, want)
		}
	}
	for _, path := range []string{"/v1/rumx", "/v1/rum", "/v1/trace", "/", ""} {
		if _, ok := FromPath(path); ok {
			t.Errorf("FromPath(%q) matched", path)
		}
	}
}

func TestAccountClass(t *testing.T) {
	t.Cleanup(func() { SetClass(AccountClass{}) })
	if InClass("abcdefgh") || Namespace("abcdefgh") != "t-abcdefgh" {
		t.Fatal("no class: every account is t-<id>")
	}
	c := AccountClass{Prefix: "zz", Path: "/zz", Namespace: "z-"}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	SetClass(c)
	if !InClass("zzabcdef") || InClass("abcdefgh") {
		t.Fatal("InClass")
	}
	if Namespace("zzabcdef") != "z-zzabcdef" || Namespace("abcdefgh") != "t-abcdefgh" {
		t.Fatal("Namespace")
	}
	for _, bad := range []AccountClass{{Prefix: "Z"}, {Prefix: "toolongpx"}, {Path: "/x"}, {Prefix: "x", Path: "x"}, {Prefix: "x", Namespace: "x"}} {
		if bad.Validate() == nil {
			t.Errorf("%+v accepted", bad)
		}
	}
	if (AccountClass{}).Validate() != nil {
		t.Error("the zero class is valid")
	}
}

func TestValidEnvironment(t *testing.T) {
	for _, ok := range []string{"production", "staging", "qa-2", "ab"} {
		if !ValidEnvironment(ok) {
			t.Errorf("%q refused", ok)
		}
	}
	for _, bad := range []string{"", "a", "Prod", "1st", "a b", "a,b", "a'b", "a-very-long-environment-name-over-32"} {
		if ValidEnvironment(bad) {
			t.Errorf("%q accepted", bad)
		}
	}
	if !ValidKind(Personal) || !ValidKind(Company) || ValidKind("team") {
		t.Error("ValidKind")
	}
}
