package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// The second factor of a user (migration 043, docs/security.md). The store
// only keeps what the API hands it: the secret already sealed and recovery
// codes already hashed.

// ErrMFAEnabled means the user already has a second factor turned on.
var ErrMFAEnabled = errors.New("two-factor authentication is already on")

// MFA is the second-factor state of a user.
type MFA struct {
	// Enabled is false while enrolment waits for the first valid code.
	Enabled      bool
	Sealed       []byte
	LastStep     int64
	EnabledAt    *time.Time
	RecoveryLeft int
}

// MFA returns the user's second factor, or ErrNotFound when there is none.
func (s *Store) MFA(ctx context.Context, userID string) (MFA, error) {
	var m MFA
	err := s.DB.QueryRow(ctx, `
		SELECT secret_sealed, enabled_at, last_step,
		       (SELECT count(*) FROM user_recovery_codes c WHERE c.user_id = m.user_id AND c.used_at IS NULL)
		FROM user_mfa m WHERE user_id=$1`, userID).Scan(&m.Sealed, &m.EnabledAt, &m.LastStep, &m.RecoveryLeft)
	if errors.Is(err, pgx.ErrNoRows) {
		return m, ErrNotFound
	}
	m.Enabled = m.EnabledAt != nil
	return m, err
}

// MFAEnabled reports whether the user signs in with a second factor.
func (s *Store) MFAEnabled(ctx context.Context, userID string) (bool, error) {
	var on bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM user_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL)`, userID).Scan(&on)
	return on, err
}

// BeginMFA stores a new pending secret, replacing an unfinished enrolment.
// It fails with ErrMFAEnabled when the second factor is already on.
func (s *Store) BeginMFA(ctx context.Context, userID string, sealed []byte) error {
	tag, err := s.DB.Exec(ctx, `
		INSERT INTO user_mfa (user_id, secret_sealed) VALUES ($1, $2)
		ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, last_step = 0, created_at = now()
		WHERE user_mfa.enabled_at IS NULL`, userID, sealed)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrMFAEnabled
	}
	return nil
}

// EnableMFA finishes enrolment: it records the step of the confirming code
// and stores the recovery code hashes, in one transaction. ErrNotFound means
// there was no pending enrolment (or the step was already used).
func (s *Store) EnableMFA(ctx context.Context, userID string, step int64, codeHashes []string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE user_mfa SET enabled_at = now(), last_step = $2
			WHERE user_id=$1 AND enabled_at IS NULL AND last_step < $2`, userID, step)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNotFound
		}
		return replaceCodes(ctx, tx, userID, codeHashes)
	})
}

func replaceCodes(ctx context.Context, tx pgx.Tx, userID string, codeHashes []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM user_recovery_codes WHERE user_id=$1`, userID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO user_recovery_codes (user_id, hash) SELECT $1, unnest($2::text[])`, userID, codeHashes)
	return err
}

// ReplaceRecoveryCodes drops every recovery code of the user and stores new
// ones (the second factor must be on).
func (s *Store) ReplaceRecoveryCodes(ctx context.Context, userID string, codeHashes []string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var on bool
		if err := tx.QueryRow(ctx, `SELECT enabled_at IS NOT NULL FROM user_mfa WHERE user_id=$1 FOR UPDATE`, userID).Scan(&on); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if !on {
			return ErrNotFound
		}
		return replaceCodes(ctx, tx, userID, codeHashes)
	})
}

// UseTOTPStep records step as the last accepted one, only if it is newer
// than the stored step: of two requests with the same code, one wins.
func (s *Store) UseTOTPStep(ctx context.Context, userID string, step int64) (bool, error) {
	tag, err := s.DB.Exec(ctx, `UPDATE user_mfa SET last_step = $2
		WHERE user_id=$1 AND enabled_at IS NOT NULL AND last_step < $2`, userID, step)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// UseRecoveryCode spends a recovery code; false when it does not exist or
// was already used.
func (s *Store) UseRecoveryCode(ctx context.Context, userID, codeHash string) (bool, error) {
	tag, err := s.DB.Exec(ctx, `UPDATE user_recovery_codes SET used_at = now()
		WHERE user_id=$1 AND hash=$2 AND used_at IS NULL
		  AND EXISTS (SELECT 1 FROM user_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL)`, userID, codeHash)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// DisableMFA removes the second factor and the recovery codes of the user.
func (s *Store) DisableMFA(ctx context.Context, userID string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM user_recovery_codes WHERE user_id=$1`, userID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `DELETE FROM user_mfa WHERE user_id=$1`, userID)
		return err
	})
}

// RequireMFA reports whether the account requires a second factor from
// every member.
func (s *Store) RequireMFA(ctx context.Context, tenantID string) (bool, error) {
	var on bool
	err := s.DB.QueryRow(ctx, `SELECT require_mfa FROM tenants WHERE id=$1`, tenantID).Scan(&on)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrNotFound
	}
	return on, err
}

// SetRequireMFA turns the account policy on or off.
func (s *Store) SetRequireMFA(ctx context.Context, tenantID string, on bool) error {
	tag, err := s.DB.Exec(ctx, `UPDATE tenants SET require_mfa=$2, updated_at=now() WHERE id=$1`, tenantID, on)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// AccountsRequiringMFA returns the names (or ids) of the user's accounts
// that require a second factor: turning it off is refused while any does.
func (s *Store) AccountsRequiringMFA(ctx context.Context, userID string) ([]string, error) {
	rows, err := s.DB.Query(ctx, `SELECT COALESCE(NULLIF(t.org_name, ''), t.id) FROM memberships m JOIN tenants t ON t.id = m.tenant_id
		WHERE m.user_id=$1 AND t.require_mfa AND t.status <> 'deleted' ORDER BY 1`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// MembersWithoutMFA returns the usernames of the account's members who have
// no second factor on.
func (s *Store) MembersWithoutMFA(ctx context.Context, tenantID string) ([]string, error) {
	rows, err := s.DB.Query(ctx, `SELECT u.username FROM memberships m JOIN users u ON u.id = m.user_id
		WHERE m.tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM user_mfa x WHERE x.user_id = u.id AND x.enabled_at IS NOT NULL)
		ORDER BY u.username`, tenantID)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if out == nil {
		out = []string{}
	}
	return out, err
}
