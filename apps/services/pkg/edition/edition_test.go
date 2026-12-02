package edition

import (
	"context"
	"testing"
)

func TestParse(t *testing.T) {
	for in, want := range map[string]Edition{"": Community, "community": Community, " Cloud ": Cloud, "cloud": Cloud} {
		if got, err := Parse(in); err != nil || got != want {
			t.Errorf("Parse(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := Parse("enterprise"); err == nil {
		t.Error("Parse accepted an unknown edition")
	}
	var zero Edition
	if !zero.IsCommunity() || zero.IsCloud() || zero.String() != "community" {
		t.Errorf("the zero edition must be community: %q", zero.String())
	}
}

func TestNoLimitsHasNoCommercialLimit(t *testing.T) {
	q, err := NoLimits{Guards: DefaultGuards()}.Quota(context.Background(), Account{ID: "abc", Plan: "starter"})
	if err != nil {
		t.Fatal(err)
	}
	if q.Commercial || q.Admission || q.Members != 0 || q.AlertRules != 0 || q.MaxProbes != 0 ||
		q.Retention(Metrics) != 0 || q.Storage(Sessions) != 0 || len(q.DailyBytes) != 0 {
		t.Fatalf("community quota carries a commercial limit: %+v", q)
	}
	if q.RateLimitRPS != 1000 || !q.RUM.Replay || q.Environments != 100 {
		t.Fatalf("community guards: %+v", q)
	}
	g := DefaultGuards()
	g.RetentionDays, g.RateLimitRPS, g.HourlySeries, g.MaxEnvironments = 14, 0, 50000, 0
	q, _ = NoLimits{Guards: g}.Quota(context.Background(), Account{})
	if q.Retention(Logs) != 14 || q.RateLimitRPS != 0 || q.HourlySeries != 50000 || q.Environments != 0 {
		t.Fatalf("configured guards: %+v", q)
	}
	// A nil Limits is the community default.
	if q, _ := QuotaOf(context.Background(), nil, Account{}); q.Commercial || q.RateLimitRPS != 1000 {
		t.Fatalf("nil Limits: %+v", q)
	}
}

func TestFixedStores(t *testing.T) {
	m, err := ParseStores("metrics=http://metrics:8428, traces=http://traces:10428/")
	if err != nil || m["traces"] != "http://traces:10428" || len(m) != 2 {
		t.Fatalf("ParseStores: %v %v", m, err)
	}
	for _, bad := range []string{"cache=http://x:1", "metrics=ftp://x", "metrics=http://a:1,metrics=http://b:1", "metrics=http://x:1/path"} {
		if _, err := ParseStores(bad); err == nil {
			t.Errorf("ParseStores(%q) accepted", bad)
		}
	}
	if m, err := ParseStores(" "); err != nil || m != nil {
		t.Fatalf("empty spec: %v %v", m, err)
	}
	f := FixedStores{URLs: m}
	if r, err := f.Ready(context.Background(), "any"); err != nil || !r.Ready {
		t.Fatalf("the fixed stores are always ready: %+v %v", r, err)
	}
	if f.Spec() != "metrics=http://metrics:8428,traces=http://traces:10428" {
		t.Fatalf("Spec: %q", f.Spec())
	}
	var _ Provisioner = f
}

func TestNoCatalog(t *testing.T) {
	var c Catalog = NoCatalog{}
	if c.DefaultPlan("personal") != CommunityPlan || c.DefaultPlan("company") != CommunityPlan {
		t.Fatal("community organizations store the community plan")
	}
	if _, ok := CatalogOf(nil).(NoCatalog); !ok {
		t.Fatal("a nil Catalog is the community catalog")
	}
}
