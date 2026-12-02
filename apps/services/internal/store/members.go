package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

// Roles of a member in an account (docs/decisions.md D27), from most to least power.
const (
	RoleOwner  = "owner"
	RoleAdmin  = "admin"
	RoleMember = "member"
	RoleViewer = "viewer"
)

var roleRank = map[string]int{RoleViewer: 1, RoleMember: 2, RoleAdmin: 3, RoleOwner: 4}

// RoleAtLeast tells whether role grants at least need.
func RoleAtLeast(role, need string) bool {
	return roleRank[role] >= roleRank[need] && roleRank[need] > 0
}

// ValidInviteRole: the owner is never invited, only created with the account.
func ValidInviteRole(r string) bool { return r == RoleAdmin || r == RoleMember || r == RoleViewer }

const InvitationTTL = 7 * 24 * time.Hour

var (
	ErrMemberLimit    = errors.New("member limit of your plan reached")
	ErrAlreadyMember  = errors.New("this person is already a member")
	ErrInvitePending  = errors.New("there is already an open invitation for this e-mail")
	ErrInviteInvalid  = errors.New("invitation is invalid, expired or already used")
	ErrInviteEmail    = errors.New("this invitation was sent to another e-mail address")
	ErrOwnerImmutable = errors.New("the owner cannot be removed or have the role changed")
	ErrInvalidRole    = errors.New("role must be admin, member or viewer")
	ErrNoAccess       = errors.New("no access to this account")
)

type Member struct {
	UserID    string    `json:"user_id"`
	Username  string    `json:"username"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	CreatedAt time.Time `json:"created_at"`
	// MFA: the member signs in with a second factor (docs/security.md).
	MFA bool `json:"mfa"`
	// ProfileID and Profile: the access profile the member holds, if any.
	ProfileID string `json:"profile_id"`
	Profile   string `json:"profile"`
}

type Invitation struct {
	ID        string    `json:"id"`
	TenantID  string    `json:"-"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	InvitedBy string    `json:"invited_by"`
	CreatedAt time.Time `json:"created_at"`
	ExpiresAt time.Time `json:"expires_at"`
	OrgName   string    `json:"org_name,omitempty"`
}

// Account is one membership of a user, for the account switcher.
type Account struct {
	TenantID string `json:"tenant_id"`
	Kind     string `json:"kind"`
	Name     string `json:"name"`
	Role     string `json:"role"`
	Status   string `json:"status"`
}

func hashInvite(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Role returns the user's role in the account, or ErrNoAccess.
func (s *Store) Role(ctx context.Context, tenantID, userID string) (string, error) {
	var role string
	err := s.DB.QueryRow(ctx, `SELECT role FROM memberships WHERE tenant_id=$1 AND user_id=$2`, tenantID, userID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoAccess
	}
	return role, err
}

// Accounts lists the user's memberships, the owned account first.
func (s *Store) Accounts(ctx context.Context, userID string) ([]Account, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT t.id, t.kind, CASE WHEN t.org_name <> '' THEN t.org_name ELSE u.username END, m.role, t.status
		FROM memberships m JOIN tenants t ON t.id = m.tenant_id JOIN users u ON u.id = t.user_id
		WHERE m.user_id=$1 AND t.status <> 'deleted'
		ORDER BY (m.role = 'owner') DESC, m.created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Account{}
	for rows.Next() {
		var a Account
		if err := rows.Scan(&a.TenantID, &a.Kind, &a.Name, &a.Role, &a.Status); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// DefaultAccount is the account a login lands on: the owned one, else the
// oldest membership.
func (s *Store) DefaultAccount(ctx context.Context, userID string) (Tenant, string, error) {
	as, err := s.Accounts(ctx, userID)
	if err != nil {
		return Tenant{}, "", err
	}
	if len(as) == 0 {
		return Tenant{}, "", ErrNotFound
	}
	t, err := s.Tenant(ctx, as[0].TenantID)
	return t, as[0].Role, err
}

func (s *Store) Members(ctx context.Context, tenantID string) ([]Member, error) {
	rows, err := s.DB.Query(ctx, `SELECT u.id, u.username, u.email, m.role, m.created_at,
		       EXISTS (SELECT 1 FROM user_mfa x WHERE x.user_id = u.id AND x.enabled_at IS NOT NULL),
		       coalesce(m.profile_id::text, ''), coalesce(p.name, '')
		FROM memberships m JOIN users u ON u.id = m.user_id LEFT JOIN access_profiles p ON p.id = m.profile_id WHERE m.tenant_id=$1
		ORDER BY (m.role = 'owner') DESC, m.created_at`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.Username, &m.Email, &m.Role, &m.CreatedAt, &m.MFA, &m.ProfileID, &m.Profile); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// SetRole changes a member's role; the owner is immutable.
func (s *Store) SetRole(ctx context.Context, tenantID, userID, role string) error {
	if !ValidInviteRole(role) {
		return ErrInvalidRole
	}
	tag, err := s.DB.Exec(ctx, `UPDATE memberships SET role=$3, profile_id = CASE WHEN $3 IN ('admin','owner') THEN NULL ELSE profile_id END WHERE tenant_id=$1 AND user_id=$2 AND role <> 'owner'`, tenantID, userID, role)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return s.ownerOrMissing(ctx, tenantID, userID)
	}
	return nil
}

func (s *Store) RemoveMember(ctx context.Context, tenantID, userID string) error {
	tag, err := s.DB.Exec(ctx, `DELETE FROM memberships WHERE tenant_id=$1 AND user_id=$2 AND role <> 'owner'`, tenantID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return s.ownerOrMissing(ctx, tenantID, userID)
	}
	return nil
}

func (s *Store) ownerOrMissing(ctx context.Context, tenantID, userID string) error {
	role, err := s.Role(ctx, tenantID, userID)
	if err == nil && role == RoleOwner {
		return ErrOwnerImmutable
	}
	return ErrNotFound
}

// seats counts members plus open invitations, under the tenant row lock.
func (s *Store) seats(ctx context.Context, tx pgx.Tx, tenantID string) (kind string, max, used int, err error) {
	var planID string
	if err = tx.QueryRow(ctx, `SELECT kind, plan_id FROM tenants WHERE id=$1 FOR UPDATE`, tenantID).Scan(&kind, &planID); err != nil {
		return
	}
	var q edition.Quota
	if q, err = s.quota(ctx, edition.Account{ID: tenantID, Plan: planID, Kind: kind}); err != nil {
		return
	}
	max = q.Members
	err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM memberships WHERE tenant_id=$1) +
		(SELECT count(*) FROM invitations WHERE tenant_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now())`, tenantID).Scan(&used)
	return
}

// CreateInvitation returns the plain token (sent by e-mail, never stored).
func (s *Store) CreateInvitation(ctx context.Context, tenantID, email, role, invitedBy string) (Invitation, string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if !ValidInviteRole(role) {
		return Invitation{}, "", ErrInvalidRole
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return Invitation{}, "", err
	}
	token := hex.EncodeToString(b)
	var inv Invitation
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		_, max, used, err := s.seats(ctx, tx, tenantID)
		if err != nil {
			return err
		}
		if max > 0 && used >= max {
			return ErrMemberLimit
		}
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
			WHERE m.tenant_id=$1 AND u.email=$2)`, tenantID, email).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrAlreadyMember
		}
		// Expired open invitations would block the unique index: close them first.
		if _, err := tx.Exec(ctx, `UPDATE invitations SET revoked_at=now() WHERE tenant_id=$1 AND email=$2
			AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`, tenantID, email); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `INSERT INTO invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
			VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text, tenant_id, email, role, invited_by::text, created_at, expires_at`,
			tenantID, email, role, hashInvite(token), invitedBy, time.Now().Add(InvitationTTL)).
			Scan(&inv.ID, &inv.TenantID, &inv.Email, &inv.Role, &inv.InvitedBy, &inv.CreatedAt, &inv.ExpiresAt); err != nil {
			return err
		}
		return audit.InTx(ctx, tx, inv.ID)
	})
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return Invitation{}, "", ErrInvitePending
	}
	return inv, token, err
}

func (s *Store) Invitations(ctx context.Context, tenantID string) ([]Invitation, error) {
	rows, err := s.DB.Query(ctx, `SELECT i.id::text, i.email, i.role, u.username, i.created_at, i.expires_at
		FROM invitations i JOIN users u ON u.id = i.invited_by
		WHERE i.tenant_id=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
		ORDER BY i.created_at DESC`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Invitation{}
	for rows.Next() {
		var i Invitation
		if err := rows.Scan(&i.ID, &i.Email, &i.Role, &i.InvitedBy, &i.CreatedAt, &i.ExpiresAt); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

func (s *Store) RevokeInvitation(ctx context.Context, tenantID, id string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE invitations SET revoked_at=now() WHERE tenant_id=$1 AND id::text=$2
		AND accepted_at IS NULL AND revoked_at IS NULL`, tenantID, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// InvitationByToken returns an open invitation (for the accept page).
func (s *Store) InvitationByToken(ctx context.Context, token string) (Invitation, error) {
	var i Invitation
	err := s.DB.QueryRow(ctx, `SELECT i.id::text, i.tenant_id, i.email, i.role, u.username, i.created_at, i.expires_at,
			CASE WHEN t.org_name <> '' THEN t.org_name ELSE o.username END
		FROM invitations i JOIN users u ON u.id = i.invited_by JOIN tenants t ON t.id = i.tenant_id JOIN users o ON o.id = t.user_id
		WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
			AND t.status IN ('provisioning','active','grace')`, hashInvite(token)).
		Scan(&i.ID, &i.TenantID, &i.Email, &i.Role, &i.InvitedBy, &i.CreatedAt, &i.ExpiresAt, &i.OrgName)
	if errors.Is(err, pgx.ErrNoRows) {
		return i, ErrInviteInvalid
	}
	return i, err
}

// accept consumes the invitation for userID inside tx.
func (s *Store) accept(ctx context.Context, tx pgx.Tx, token, userID, userEmail string) (Invitation, error) {
	var inv Invitation
	err := tx.QueryRow(ctx, `SELECT id::text, tenant_id, email, role FROM invitations
		WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`, hashInvite(token)).
		Scan(&inv.ID, &inv.TenantID, &inv.Email, &inv.Role)
	if errors.Is(err, pgx.ErrNoRows) {
		return inv, ErrInviteInvalid
	}
	if err != nil {
		return inv, err
	}
	// The token proves access to that mailbox only.
	if !strings.EqualFold(inv.Email, userEmail) {
		return inv, ErrInviteEmail
	}
	var members, max int
	var planID string
	if err := tx.QueryRow(ctx, `SELECT plan_id FROM tenants WHERE id=$1 FOR UPDATE`, inv.TenantID).Scan(&planID); err != nil {
		return inv, err
	}
	q, err := s.quota(ctx, edition.Account{ID: inv.TenantID, Plan: planID})
	if err != nil {
		return inv, err
	}
	max = q.Members
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM memberships WHERE tenant_id=$1`, inv.TenantID).Scan(&members); err != nil {
		return inv, err
	}
	if max > 0 && members >= max {
		return inv, ErrMemberLimit
	}
	tag, err := tx.Exec(ctx, `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, inv.TenantID, userID, inv.Role)
	if err != nil {
		return inv, err
	}
	if tag.RowsAffected() == 0 {
		return inv, ErrAlreadyMember
	}
	_, err = tx.Exec(ctx, `UPDATE invitations SET accepted_at=now() WHERE id::text=$1`, inv.ID)
	return inv, err
}

// AcceptInvitation adds an existing user to the inviting account.
func (s *Store) AcceptInvitation(ctx context.Context, token string, u User) (Invitation, error) {
	var inv Invitation
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		inv, err = s.accept(ctx, tx, token, u.ID, u.Email)
		return err
	})
	return inv, err
}

// SignupFromInvitation creates a user that only belongs to the inviting
// account (no own account is provisioned). The e-mail counts as verified:
// the token was delivered to it.
func (s *Store) SignupFromInvitation(ctx context.Context, token, username, pwHash string) (User, Invitation, error) {
	var u User
	var inv Invitation
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var email string
		err := tx.QueryRow(ctx, `SELECT email FROM invitations WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`,
			hashInvite(token)).Scan(&email)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInviteInvalid
		}
		if err != nil {
			return err
		}
		err = tx.QueryRow(ctx, `INSERT INTO users (email, username, password_hash, email_verified) VALUES (lower($1), $2, $3, true)
			RETURNING id, email, username, password_hash, email_verified, read_only, created_at`, email, username, pwHash).
			Scan(&u.ID, &u.Email, &u.Username, &u.PasswordHash, &u.EmailVerified, &u.ReadOnly, &u.CreatedAt)
		if err != nil {
			return err
		}
		inv, err = s.accept(ctx, tx, token, u.ID, u.Email)
		return err
	})
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return User{}, Invitation{}, ErrDuplicate
	}
	return u, inv, err
}
