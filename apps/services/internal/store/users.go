package store

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/ids"
	"github.com/nochaosio/nochaos/apps/services/internal/tokens"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

type User struct {
	ID            string
	Email         string
	Username      string
	PasswordHash  string
	EmailVerified bool
	ReadOnly      bool
	// MustChangePassword: the default admin of a community first run, until
	// it picks its own password (POST /api/auth/password).
	MustChangePassword bool
	CreatedAt          time.Time
}

// Names with a meaning in Grafana, the platform or e-mail.
var reservedUsernames = map[string]bool{"admin": true, "administrator": true, "root": true, "grafana": true, "system": true,
	"support": true, "security": true, "postmaster": true, "nochaos": true, "openobs": true, "demo": true}

var usernameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$`)

// ReservedUsername reports whether a username is taken by the platform.
func ReservedUsername(name string) bool { return reservedUsernames[strings.ToLower(name)] }

// ValidUsername reports whether a username has the allowed shape: 3 to 32
// letters, digits, "_", "." or "-", starting with a letter or digit.
func ValidUsername(name string) bool { return usernameRe.MatchString(name) }

// Signup creates a user (e-mail not verified yet), its organization
// (pending, on the edition's default plan), the owner membership, the
// default environment and its first ingest key. The edition hears it
// (edition.Accounts.Changed "signup") in its transaction.
func (s *Store) Signup(ctx context.Context, email, username, pwHash, verifyToken string, kind signals.Kind, orgName string) (User, Tenant, string, error) {
	var u User
	var t Tenant
	var plain string
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		u, t, plain, err = SignupTx(ctx, tx, NewSignup{Email: email, Username: username, PasswordHash: pwHash, VerifyToken: verifyToken,
			Kind: kind, OrgName: orgName, Plan: edition.CatalogOf(s.Catalog).DefaultPlan(kind)})
		if err != nil {
			return err
		}
		return edition.AccountsOf(s.Lifecycle).Changed(ctx, tx, t.ID, "signup")
	})
	if err != nil {
		return User{}, Tenant{}, "", err
	}
	return u, t, plain, nil
}

// NewSignup is a person's sign-up: the owner and the organization.
type NewSignup struct {
	Email, Username, PasswordHash string
	// VerifyToken is mailed to the owner; its hash is stored.
	VerifyToken string
	Kind        signals.Kind
	OrgName     string
	Plan        string // tenants.plan_id
}

// SignupTx creates, in tx, the user of a sign-up (e-mail not verified),
// its organization (pending), the owner membership, the default
// environment and its first ingest key, whose plain value it returns.
// ErrDuplicate: the e-mail or username is taken (tx is then aborted).
func SignupTx(ctx context.Context, tx pgx.Tx, n NewSignup) (User, Tenant, string, error) {
	if !signals.ValidKind(n.Kind) {
		return User{}, Tenant{}, "", ErrInvalidKind
	}
	var u User
	plain, hash, display := tokens.Generate()
	err := tx.QueryRow(ctx, `
		INSERT INTO users (email, username, password_hash, verify_token) VALUES (lower($1), $2, $3, nullif($4, ''))
		RETURNING id, email, username, password_hash, email_verified, read_only, created_at`,
		n.Email, n.Username, n.PasswordHash, HashSecret(n.VerifyToken)).Scan(&u.ID, &u.Email, &u.Username, &u.PasswordHash, &u.EmailVerified, &u.ReadOnly, &u.CreatedAt)
	if err != nil {
		return User{}, Tenant{}, "", duplicate(err)
	}
	// Nothing is provisioned until the email is verified: an unverified
	// sign-up costs no stack and its key is refused.
	t := Tenant{ID: ids.TenantID(), UserID: u.ID, Kind: string(n.Kind), OrgName: n.OrgName, PlanID: n.Plan, Status: StatusPending, EventsEnabled: true}
	err = tx.QueryRow(ctx, `
		INSERT INTO tenants (id, user_id, kind, org_name, plan_id, status, events_enabled) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING created_at`,
		t.ID, t.UserID, t.Kind, t.OrgName, t.PlanID, t.Status).Scan(&t.CreatedAt)
	if err != nil {
		return User{}, Tenant{}, "", duplicate(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'owner')`, t.ID, u.ID); err != nil {
		return User{}, Tenant{}, "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO environments (tenant_id, name) VALUES ($1,$2)`, t.ID, signals.DefaultEnvironment); err != nil {
		return User{}, Tenant{}, "", err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO ingest_tokens (tenant_id, hash, display, environment) VALUES ($1,$2,$3,$4)`, t.ID, hash, display, signals.DefaultEnvironment); err != nil {
		return User{}, Tenant{}, "", err
	}
	return u, t, plain, nil
}

// duplicate maps a unique violation to ErrDuplicate.
func duplicate(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return ErrDuplicate
	}
	return err
}

func (s *Store) UserByLogin(ctx context.Context, login string) (User, error) {
	var u User
	err := s.DB.QueryRow(ctx, `
		SELECT id, email, username, password_hash, email_verified, read_only, must_change_password, created_at FROM users
		WHERE email = lower($1) OR username = $1`, login).
		Scan(&u.ID, &u.Email, &u.Username, &u.PasswordHash, &u.EmailVerified, &u.ReadOnly, &u.MustChangePassword, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

func (s *Store) UserByID(ctx context.Context, id string) (User, error) {
	var u User
	err := s.DB.QueryRow(ctx, `
		SELECT id, email, username, password_hash, email_verified, read_only, must_change_password, created_at FROM users WHERE id=$1`, id).
		Scan(&u.ID, &u.Email, &u.Username, &u.PasswordHash, &u.EmailVerified, &u.ReadOnly, &u.MustChangePassword, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

// HashSecret is how one-time tokens (e-mail verification, password reset)
// are stored: a database read never yields a usable link. "" stays "".
func HashSecret(token string) string {
	if token == "" {
		return ""
	}
	return hashInvite(token)
}

// VerifyEmail confirms the address and tells the edition
// (edition.Accounts.Verified: it may start a pending organization). It returns the account whose life started, or "" when none did
// (a member of another account, or an account that was already verified).
func (s *Store) VerifyEmail(ctx context.Context, token string) (string, error) {
	if token == "" {
		return "", ErrNotFound
	}
	started := ""
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var userID string
		err := tx.QueryRow(ctx, `UPDATE users SET email_verified=true, verify_token=NULL WHERE verify_token=$1 RETURNING id`, HashSecret(token)).Scan(&userID)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		started, err = edition.AccountsOf(s.Lifecycle).Verified(ctx, tx, userID)
		return err
	})
	return started, err
}

// SetVerifyToken replaces the verification token of a user whose email is not
// verified yet and returns the address; ErrNotFound when already verified.
func (s *Store) SetVerifyToken(ctx context.Context, userID, token string) (string, error) {
	var email string
	err := s.DB.QueryRow(ctx, `UPDATE users SET verify_token=$2 WHERE id=$1 AND NOT email_verified RETURNING email`, userID, HashSecret(token)).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return email, err
}

// SetResetToken returns the stored address: mail goes there, never to the
// address typed in the form.
func (s *Store) SetResetToken(ctx context.Context, email, token string, expires time.Time) (string, error) {
	var stored string
	err := s.DB.QueryRow(ctx, `UPDATE users SET reset_token=$2, reset_expires=$3 WHERE email=lower($1) AND NOT read_only RETURNING email`,
		email, HashSecret(token), expires).Scan(&stored)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return stored, err
}

// ChangePassword sets a signed-in user's new password and clears
// must_change_password.
func (s *Store) ChangePassword(ctx context.Context, userID, pwHash string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1 AND NOT read_only`, userID, pwHash)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// ResetPassword returns the user id, so the caller can end its sessions.
func (s *Store) ResetPassword(ctx context.Context, token, pwHash string) (string, error) {
	if token == "" {
		return "", ErrNotFound
	}
	var id string
	err := s.DB.QueryRow(ctx, `
		UPDATE users SET password_hash=$2, reset_token=NULL, reset_expires=NULL, must_change_password=false
		WHERE reset_token=$1 AND reset_expires > now() RETURNING id::text`, HashSecret(token), pwHash).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return id, err
}
