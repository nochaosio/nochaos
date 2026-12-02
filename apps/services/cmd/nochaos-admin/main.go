// Command nochaos-admin runs one-off account operations against the
// platform's database, with the same code paths as the API. It ships in the
// services image and runs inside the API pod, which already has DATABASE_URL:
//
//	kubectl -n oop-platform exec deploy/api -- nochaos-admin list-accounts
//	kubectl -n oop-platform exec deploy/api -- nochaos-admin module-optin -tenant ab12cd34 -module mcp
//	kubectl -n oop-platform exec deploy/api -- nochaos-admin mfa-reset -user ana
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

const usage = `usage: nochaos-admin <command> [flags]

commands:
  list-accounts   [-all]
                  accounts that are not deleted (all of them with -all)
  module-optin    -tenant ID -module NAME [-off]
                  opt an account into an off-by-default module (or out with -off);
                  the module's flag rule must honour the opt-in (module.mcp does)
  mfa-reset       -user LOGIN
                  turn off two-factor authentication of a user who lost the phone and the
                  recovery codes (check who is asking first: docs/security.md)
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := db.Connect(ctx, env.String("DATABASE_URL", ""))
	if err != nil {
		fail("database: %v", err)
	}
	defer pool.Close()
	st := &store.Store{DB: pool}

	cmd, args := os.Args[1], os.Args[2:]
	switch cmd {
	case "list-accounts":
		err = listAccounts(ctx, st, args)
	case "module-optin":
		err = moduleOptIn(ctx, st, args)
	case "mfa-reset":
		err = mfaReset(ctx, st, args)
	default:
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if err != nil {
		fail("%s: %v", cmd, err)
	}
}

func fail(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "nochaos-admin: "+format+"\n", a...)
	os.Exit(1)
}

func listAccounts(ctx context.Context, st *store.Store, args []string) error {
	fs := flag.NewFlagSet("list-accounts", flag.ExitOnError)
	all := fs.Bool("all", false, "include deleted accounts")
	_ = fs.Parse(args)
	rows, err := st.DB.Query(ctx, `SELECT t.id, u.username, u.email, t.kind, t.status, t.created_at
		FROM tenants t JOIN users u ON u.id = t.user_id
		WHERE $1 OR t.status <> 'deleted' ORDER BY t.created_at`, *all)
	if err != nil {
		return err
	}
	defer rows.Close()
	w := tabwriter.NewWriter(os.Stdout, 0, 2, 2, ' ', 0)
	fmt.Fprintln(w, "ACCOUNT\tUSERNAME\tEMAIL\tKIND\tSTATUS\tCREATED")
	for rows.Next() {
		var id, user, email, kind, status string
		var created time.Time
		if err := rows.Scan(&id, &user, &email, &kind, &status, &created); err != nil {
			return err
		}
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%s\n", id, user, email, kind, status, created.UTC().Format("2006-01-02"))
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return w.Flush()
}

// optInModules are the modules whose flag rule reads the opt-in list
// (infra/flags/modules.flagd.json; TestOptInModulesMatchFlags
// keeps the two in step). Opting in to a module whose rule ignores the list
// would print success and change nothing.
var optInModules = map[string]bool{
	"analytics": true, "anomalies": true, "catalog": true, "incidents": true,
	"mcp": true, "notebooks": true, "templates": true,
}

func optInModuleNames() string {
	names := make([]string, 0, len(optInModules))
	for m := range optInModules {
		names = append(names, m)
	}
	sort.Strings(names)
	return strings.Join(names, ", ")
}

func moduleOptIn(ctx context.Context, st *store.Store, args []string) error {
	fs := flag.NewFlagSet("module-optin", flag.ExitOnError)
	tenant := fs.String("tenant", "", "account id (required)")
	module := fs.String("module", "", "module name, e.g. mcp (required)")
	off := fs.Bool("off", false, "remove the opt-in instead")
	_ = fs.Parse(args)
	if *tenant == "" || !optInModules[*module] {
		return errors.New("-tenant is required and -module must be one of: " + optInModuleNames())
	}
	list, err := st.SetModuleOptIn(ctx, *tenant, *module, !*off)
	if errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("account %s not found", *tenant)
	}
	if err != nil {
		return err
	}
	supportAudit(ctx, st, *tenant, "module.optin", map[string]any{"module": *module, "on": !*off})
	fmt.Printf("account   %s\noptin     %s\n(the API sees it within the flag cache TTL, 10 s)\n", *tenant, strings.Join(list, ", "))
	return nil
}

// supportEvent is an audit event for an operator action (actor kind support).
func supportEvent(tenant, action string, details map[string]any) audit.Event {
	details["tool"] = "nochaos-admin"
	return audit.Event{TenantID: tenant, ActorKind: audit.KindSupport, Action: action,
		TargetType: "account", TargetID: tenant, Details: details}
}

// supportAudit records an operator action that already succeeded; a failure
// is reported, never undoes the action.
func supportAudit(ctx context.Context, st *store.Store, tenant, action string, details map[string]any) {
	if err := st.WriteAudit(ctx, supportEvent(tenant, action, details)); err != nil {
		fmt.Fprintf(os.Stderr, "warning: audit event not written: %v\n", err)
	}
}

// mfaReset removes the second factor of a user (support: lost phone and
// recovery codes). The user signs in with the password alone and can set it
// up again; an account that requires it sends them to enrol right away.
func mfaReset(ctx context.Context, st *store.Store, args []string) error {
	fs := flag.NewFlagSet("mfa-reset", flag.ExitOnError)
	login := fs.String("user", "", "username or e-mail (required)")
	_ = fs.Parse(args)
	if strings.TrimSpace(*login) == "" {
		return errors.New("-user is required")
	}
	u, err := st.UserByLogin(ctx, strings.TrimSpace(*login))
	if err != nil {
		return err
	}
	on, err := st.MFAEnabled(ctx, u.ID)
	if err != nil {
		return err
	}
	if err := st.DisableMFA(ctx, u.ID); err != nil {
		return err
	}
	if !on {
		fmt.Printf("user %s: two-factor authentication was not on (pending set-up cleared)\n", u.Username)
		return nil
	}
	fmt.Printf("user %s: two-factor authentication turned off; the password alone signs in now\n", u.Username)
	return nil
}
