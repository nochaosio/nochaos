package edition

import (
	"context"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// ClassAdmission admits the ingestion of the accounts of the edition's
// account class (signals.AccountClass). authz asks it for every request of
// such an account, after the token, the status, the account's deadline
// (extension.Host.SetTenantDeadline) and the rate guard, with the request's
// decoded body size. Nil: those accounts cannot ingest (503).
type ClassAdmission interface {
	// Admit reserves bytes of signal against org's allowance. 0 lets the
	// request in; otherwise it is the HTTP status and the reason authz
	// answers (the edition names its reasons and their messages,
	// bootstrap.Extensions.AuthzMessages).
	Admit(ctx context.Context, org string, signal signals.Signal, bytes int64) (code int, reason string)
}
