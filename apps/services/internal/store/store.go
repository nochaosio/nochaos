// Package store holds all access to the management PostgreSQL, one file per
// domain: users (sign-up, verification, passwords), tenants, tokens (API keys
// and environments), usage, members, setup, mfa, profiles, audit, mcp, and
// the accounts an edition creates (accounts.go). An edition's own tables and
// columns are its own, in its own migrations (bootstrap.Extensions.Migrate).
package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

var (
	ErrNotFound       = errors.New("not found")
	ErrDuplicate      = errors.New("email or username already registered")
	ErrTokenLimit     = errors.New("limit of 3 active API keys per environment reached; revoke one before creating another")
	ErrInvalidPlan    = errors.New("invalid plan")
	ErrTenantInactive = errors.New("account suspended or deleted")
	ErrEnvLimit       = errors.New("environment limit of your plan reached")
	ErrEnvInvalid     = errors.New("environment name must be 2-32 chars: lowercase letters, digits and dashes, starting with a letter")
	ErrEnvUnknown     = errors.New("unknown environment")
	ErrEnvInUse       = errors.New("environment still has active API keys; revoke them first")
	ErrEnvLast        = errors.New("an account needs at least one environment")
	ErrInvalidKind    = errors.New("account type must be personal or company")
	ErrPlanKind       = errors.New("this plan is not available for your account type")
)

// Account statuses (pkg/signals, shared with another edition).
const (
	StatusPending      = signals.StatusPending
	StatusProvisioning = signals.StatusProvisioning
	StatusActive       = signals.StatusActive
	StatusGrace        = signals.StatusGrace
	StatusExpired      = signals.StatusExpired
	StatusSuspended    = signals.StatusSuspended
	StatusDeleted      = signals.StatusDeleted
)

type Store struct {
	DB *pgxpool.Pool
	// Limits answers what an organization may use (members, environments).
	// Nil: the community edition, no commercial limit (docs/editions.md).
	Limits edition.Limits
	// Catalog names the plan a new organization stores. Nil: the community
	// edition (edition.NoCatalog).
	Catalog edition.Catalog
	// Lifecycle hears status changes and verifications inside their
	// transactions. Nil: the community edition (edition.NoAccounts).
	Lifecycle edition.Accounts
}

// quota asks Limits about an organization (community default when nil).
func (s *Store) quota(ctx context.Context, a edition.Account) (edition.Quota, error) {
	return edition.QuotaOf(ctx, s.Limits, a)
}
