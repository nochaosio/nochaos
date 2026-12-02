package edition

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Accounts hears the life of an organization from inside the platform's
// own transactions, so what the edition keeps about it in its own tables
// changes atomically with it.
//
// The community edition keeps nothing more (NoAccounts).
type Accounts interface {
	// Changed is called in the transaction that changed org. what names
	// the change: "status:<status>" or "events" (the events store switched).
	Changed(ctx context.Context, tx pgx.Tx, org, what string) error
	// Verified is called in the transaction that verified user's e-mail
	// address. It returns the organization whose life starts with it (a
	// pending organization the edition starts now), or "".
	Verified(ctx context.Context, tx pgx.Tx, user string) (org string, err error)
}

// NoAccounts is the community Accounts: nothing to keep in step.
type NoAccounts struct{}

// Changed implements Accounts.
func (NoAccounts) Changed(context.Context, pgx.Tx, string, string) error { return nil }

// Verified implements Accounts.
func (NoAccounts) Verified(context.Context, pgx.Tx, string) (string, error) { return "", nil }

// AccountsOf returns a, or NoAccounts when a is nil.
func AccountsOf(a Accounts) Accounts {
	if a == nil {
		return NoAccounts{}
	}
	return a
}
