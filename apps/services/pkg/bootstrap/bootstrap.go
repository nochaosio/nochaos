// Package bootstrap starts the nochaos services with the extension points
// of an edition (docs/editions.md).
//
// The commands under cmd/ call it with Extensions read from the
// environment. another edition imports this package from its own module and
// calls the same functions with its own Limits and Provisioner: this is why
// the bootstrap lives under pkg/ and not internal/.
package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Extensions are what an edition plugs into the services.
type Extensions struct {
	Edition edition.Edition
	// Limits answers what an organization may use. Nil: community
	// edition.NoLimits with Guards. The cloud edition has no default: the
	// API, authz and the rum-collector refuse to start without the
	// edition's Limits, which its binaries pass.
	Limits edition.Limits
	// Provisioner creates and reports the stores of an organization. Nil:
	// community the fixed stores; cloud stores per tenant made outside the
	// platform (another edition's tenant-sync), ready once they answer.
	Provisioner edition.Provisioner
	// Catalog names the plan a new organization stores. Nil: community
	// edition.NoCatalog; the cloud API refuses to start without one.
	Catalog edition.Catalog
	// Accounts hears the life of organizations. Nil: community
	// edition.NoAccounts; the cloud API refuses to start without one.
	Accounts edition.Accounts
	// Migrate applies the edition's own schema (its tables, in its own
	// migration sequence) after the platform's migrations, on every API
	// start. Nil: the community edition has none.
	Migrate func(ctx context.Context, db *pgxpool.Pool) error
	// Stores are the fixed store URLs (TENANT_BACKENDS). Required in the
	// community edition; in the cloud empty means one stack per tenant.
	Stores map[string]string
	// Admission builds the ingestion admission of authz (pkg/edition).
	// Nil: none.
	Admission func(h extension.AuthzHost) edition.Admission
	// Class is the edition's account class (signals.AccountClass): accounts
	// it creates itself, set apart by an id prefix, held to a deadline and
	// admitted by ClassAdmission. The zero value: none. FromEnv reads it
	// from ACCOUNT_CLASS_PREFIX, ACCOUNT_CLASS_PATH and
	// ACCOUNT_CLASS_NAMESPACE, so the binaries an edition runs unchanged
	// (tenant-router, alerter, nochaos-admin) agree with its own.
	Class signals.AccountClass
	// ClassAdmission builds the admission of the accounts of Class
	// (pkg/edition). Nil: they cannot ingest.
	ClassAdmission func(h extension.AuthzHost) edition.ClassAdmission
	// AuthzMessages replace the text authz answers for a refusal, by
	// reason (the reasons of the edition's Admission and ClassAdmission).
	AuthzMessages map[string]string
	// APIExtensions add routes and jobs to the API (pkg/extension). The
	// binaries of this repository have none; another edition passes its own.
	APIExtensions []extension.API
	// PublicSignup: an API extension serves POST /api/auth/signup (the
	// platform then neither serves it nor runs the first run). Off: the
	// installation's one organization is made by the first run
	// (POST /api/setup or ADMIN_EMAIL), people join by invitation.
	PublicSignup bool
}

// FromEnv reads the extensions of this repository's own binaries:
//
//	EDITION            community (default) or cloud
//	TENANT_BACKENDS    the fixed stores, "metrics=http://metrics:8428,..."
//	RATE_LIMIT_RPS     community: ingestion requests per second per organization (1000; 0 = off)
//	MAX_HOURLY_SERIES  community: new metric series per hour (0 = not enforced by the platform)
//	MAX_DAILY_SERIES   community: new metric series per day (0 = not enforced by the platform)
//	RETENTION_DAYS     community: how far back queries may read (0 = the stores decide)
//	RUM_REPLAY         community: keep session recordings (true)
//	MAX_ENVIRONMENTS   community: environments per organization (100; 0 = no limit)
//	ACCOUNT_CLASS_PREFIX, ACCOUNT_CLASS_PATH, ACCOUNT_CLASS_NAMESPACE
//	                   the edition's account class (Extensions.Class); unset: none
func FromEnv() (Extensions, error) {
	ed, err := edition.FromEnv()
	if err != nil {
		return Extensions{}, err
	}
	stores, err := edition.ParseStores(env.String("TENANT_BACKENDS", ""))
	if err != nil {
		return Extensions{}, err
	}
	x := Extensions{Edition: ed, Stores: stores, Class: signals.AccountClass{
		Prefix:    env.String("ACCOUNT_CLASS_PREFIX", ""),
		Path:      env.String("ACCOUNT_CLASS_PATH", ""),
		Namespace: env.String("ACCOUNT_CLASS_NAMESPACE", ""),
	}}
	if err := x.Class.Validate(); err != nil {
		return Extensions{}, err
	}
	if ed.IsCommunity() {
		g := edition.DefaultGuards()
		g.RateLimitRPS = env.Int("RATE_LIMIT_RPS", g.RateLimitRPS)
		g.HourlySeries = env.Int("MAX_HOURLY_SERIES", 0)
		g.DailySeries = env.Int("MAX_DAILY_SERIES", 0)
		g.RetentionDays = env.Int("RETENTION_DAYS", 0)
		g.Replay = env.Bool("RUM_REPLAY", true)
		g.MaxEnvironments = env.Int("MAX_ENVIRONMENTS", g.MaxEnvironments)
		x.Limits = edition.NoLimits{Guards: g}
	}
	return x, nil
}

// ErrNoStores: a community installation without its fixed stores. The
// managed service runs one stack per tenant and must say EDITION=cloud; a
// cloud image started without it stops here instead of serving the
// community edition to paying customers.
var ErrNoStores = errors.New("the community edition needs TENANT_BACKENDS (the fixed store URLs); the managed service must set EDITION=cloud")

// ErrNoPlanCatalog: a service of the cloud edition started without the
// cloud's extension points. The managed service runs another edition's
// binaries, which pass them; this repository's own binaries serve the
// community edition only.
var ErrNoPlanCatalog = errors.New("the cloud edition (EDITION=cloud) runs its own binaries, which bring its extension points: this binary has no Limits, Catalog or Accounts for it")

// Normalize fills the defaults of the edition and checks the combination.
// The cloud edition gets no defaults (see Require).
func (x Extensions) Normalize() (Extensions, error) {
	x.Edition = x.Edition.Normalize()
	if err := x.Class.Validate(); err != nil {
		return x, err
	}
	if x.Edition.IsCommunity() {
		if len(x.Stores) == 0 {
			return x, ErrNoStores
		}
		if x.Limits == nil {
			x.Limits = edition.NoLimits{Guards: edition.DefaultGuards()}
		}
		if x.Provisioner == nil {
			x.Provisioner = edition.FixedStores{URLs: x.Stores}
		}
		if x.Catalog == nil {
			x.Catalog = edition.NoCatalog{}
		}
		if x.Accounts == nil {
			x.Accounts = edition.NoAccounts{}
		}
	}
	return x, nil
}

// Need names the extension points a service needs.
type Need struct{ Limits, Catalog, Accounts bool }

// Require checks that a cloud service got the extension points it needs
// (community services always have them after Normalize).
func (x Extensions) Require(n Need) error {
	if !x.Edition.IsCloud() {
		return nil
	}
	if (n.Limits && x.Limits == nil) || (n.Catalog && x.Catalog == nil) || (n.Accounts && x.Accounts == nil) {
		return ErrNoPlanCatalog
	}
	return nil
}

// prepare normalizes x and checks what the service needs, or stops it.
func prepare(log *slog.Logger, x Extensions, n Need) Extensions {
	x, err := x.Normalize()
	if err == nil {
		err = x.Require(n)
	}
	if err != nil {
		run.Fatal(log, "edition", err)
	}
	signals.SetClass(x.Class)
	return x
}

// Setup reads the extensions from the environment, applies the store URLs
// and stops the process on a bad configuration. Every service calls it first.
func Setup(log *slog.Logger) Extensions {
	x, err := FromEnv()
	if err != nil {
		run.Fatal(log, "edition", err)
	}
	return Apply(log, x)
}

// Apply normalizes x and applies the store URLs (backends). It stops the
// process on a bad combination.
func Apply(log *slog.Logger, x Extensions) Extensions {
	x, err := x.Normalize()
	if err != nil {
		run.Fatal(log, "edition", err)
	}
	if err := backends.Configure(edition.FixedStores{URLs: x.Stores}.Spec()); err != nil {
		run.Fatal(log, "tenant backends", err)
	}
	signals.SetClass(x.Class)
	log.Info("edition", "edition", x.Edition.String(), "fixed_stores", len(x.Stores) > 0)
	return x
}

// RequireCloud stops a cloud-only service (another edition's binaries) started
// outside the cloud edition. The caller then sets its extension points
// (Limits, Catalog, Accounts, ...) before API, Authz or RUMCollector.
func RequireCloud(log *slog.Logger, service string) Extensions {
	x, err := FromEnv()
	if err != nil {
		run.Fatal(log, "edition", err)
	}
	if !x.Edition.IsCloud() {
		run.Fatal(log, "edition", fmt.Errorf("%s runs only in the cloud edition (EDITION=cloud): the community edition has fixed stores", service))
	}
	return Apply(log, x)
}
