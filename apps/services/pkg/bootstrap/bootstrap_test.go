package bootstrap

import (
	"errors"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

func TestFromEnvDefaultsToCommunity(t *testing.T) {
	t.Setenv("EDITION", "")
	t.Setenv("TENANT_BACKENDS", "metrics=http://metrics:8428")
	t.Setenv("RATE_LIMIT_RPS", "250")
	t.Setenv("RETENTION_DAYS", "21")
	x, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if !x.Edition.IsCommunity() || x.Stores["metrics"] != "http://metrics:8428" {
		t.Fatalf("FromEnv: %+v", x)
	}
	nl, ok := x.Limits.(edition.NoLimits)
	if !ok || nl.Guards.RateLimitRPS != 250 || nl.Guards.RetentionDays != 21 || !nl.Guards.Replay {
		t.Fatalf("community limits from the environment: %#v", x.Limits)
	}
	x, err = x.Normalize()
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := x.Provisioner.(edition.FixedStores); !ok {
		t.Fatalf("community provisioner: %T", x.Provisioner)
	}
	if x.Class != (signals.AccountClass{}) {
		t.Fatalf("the community edition has no account class: %+v", x.Class)
	}
}

// The account class comes from the environment too, so the binaries an
// edition runs unchanged agree with its own; a malformed one stops.
func TestFromEnvAccountClass(t *testing.T) {
	t.Setenv("TENANT_BACKENDS", "metrics=http://metrics:8428")
	t.Setenv("ACCOUNT_CLASS_PREFIX", "zz")
	t.Setenv("ACCOUNT_CLASS_PATH", "/zz")
	t.Setenv("ACCOUNT_CLASS_NAMESPACE", "z-")
	x, err := FromEnv()
	if err != nil || x.Class != (signals.AccountClass{Prefix: "zz", Path: "/zz", Namespace: "z-"}) {
		t.Fatalf("class: %+v %v", x.Class, err)
	}
	t.Setenv("ACCOUNT_CLASS_PREFIX", "Not valid")
	if _, err := FromEnv(); err == nil {
		t.Fatal("a malformed class prefix was accepted")
	}
}

// A cloud image started without EDITION=cloud has no fixed stores: it must
// stop rather than serve the community edition.
func TestCommunityWithoutStoresRefusesToStart(t *testing.T) {
	if _, err := (Extensions{}).Normalize(); !errors.Is(err, ErrNoStores) {
		t.Fatalf("community without TENANT_BACKENDS: %v", err)
	}
}

// The cloud edition has no defaults for its commercial extension points:
// another edition's binaries pass them, and a service that needs one refuses
// to start without it (this repository's own api, authz and rum-collector
// with EDITION=cloud).
func TestCloudNeedsNochaosCloudExtensions(t *testing.T) {
	t.Setenv("EDITION", "cloud")
	t.Setenv("TENANT_BACKENDS", "")
	x, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if x, err = x.Normalize(); err != nil {
		t.Fatal(err)
	}
	if !x.Edition.IsCloud() || x.Limits != nil || x.Catalog != nil || x.Accounts != nil || x.Provisioner != nil {
		t.Fatalf("cloud extensions without nochaos-cloud: %#v", x)
	}
	if err := x.Require(Need{Limits: true}); !errors.Is(err, ErrNoPlanCatalog) {
		t.Fatalf("a cloud service without Limits: %v", err)
	}
	if err := x.Require(Need{}); err != nil {
		t.Fatalf("a cloud service that needs nothing (tenant-router, alerter): %v", err)
	}
	x.Limits, x.Catalog, x.Accounts = edition.NoLimits{}, edition.NoCatalog{}, edition.NoAccounts{}
	if err := x.Require(Need{Limits: true, Catalog: true, Accounts: true}); err != nil {
		t.Fatalf("with nochaos-cloud's extension points: %v", err)
	}
	// The community edition always has its defaults.
	c, err := Extensions{Stores: map[string]string{"metrics": "http://m"}}.Normalize()
	if err != nil || c.Require(Need{Limits: true, Catalog: true, Accounts: true}) != nil {
		t.Fatalf("community: %v", err)
	}
	t.Setenv("EDITION", "saas")
	if _, err := FromEnv(); err == nil {
		t.Fatal("an unknown EDITION was accepted")
	}
}
