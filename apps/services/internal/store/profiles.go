package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// Access levels of a profile for one module.
const (
	AccessNone  = "none"
	AccessRead  = "read"
	AccessWrite = "write"
)

// MaxProfiles bounds the profiles of one account.
const MaxProfiles = 50

var (
	ErrProfileNotFound = errors.New("access profile not found")
	ErrProfileName     = errors.New("an access profile with this name already exists")
	ErrProfileLimit    = fmt.Errorf("an account has at most %d access profiles", MaxProfiles)
	ErrProfileManager  = errors.New("owners and admins manage the account and never get an access profile")
)

// AccessProfile is a named set of per-module permissions.
type AccessProfile struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Permissions map[string]string `json:"permissions"`
	Members     int               `json:"members"`
	CreatedAt   time.Time         `json:"created_at"`
	UpdatedAt   time.Time         `json:"updated_at"`
}

// ValidatePermissions accepts known modules with none, read or write.
func ValidatePermissions(p map[string]string) error {
	known := map[string]bool{}
	for _, m := range features.All {
		known[string(m)] = true
	}
	for k, v := range p {
		if !known[k] {
			return fmt.Errorf("unknown feature %q (one of %s)", k, strings.Join(ModuleNames(), ", "))
		}
		if v != AccessNone && v != AccessRead && v != AccessWrite {
			return fmt.Errorf("feature %s: access must be none, read or write", k)
		}
	}
	return nil
}

// ModuleNames lists the features a profile can name, sorted.
func ModuleNames() []string {
	out := make([]string, 0, len(features.All))
	for _, m := range features.All {
		out = append(out, string(m))
	}
	sort.Strings(out)
	return out
}

func validProfile(name, desc string, perms map[string]string) error {
	if n := strings.TrimSpace(name); n == "" || len(n) > 60 {
		return errors.New("name must have 1 to 60 characters")
	}
	if len(desc) > 300 {
		return errors.New("description must have at most 300 characters")
	}
	return ValidatePermissions(perms)
}

// Profiles lists the account's profiles with how many members hold each.
func (s *Store) Profiles(ctx context.Context, tenantID string) ([]AccessProfile, error) {
	rows, err := s.DB.Query(ctx, `SELECT p.id::text, p.name, p.description, p.permissions, p.created_at, p.updated_at,
		(SELECT count(*) FROM memberships m WHERE m.profile_id = p.id)
		FROM access_profiles p WHERE p.tenant_id=$1 ORDER BY p.name`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AccessProfile{}
	for rows.Next() {
		var p AccessProfile
		var raw []byte
		if err := rows.Scan(&p.ID, &p.Name, &p.Description, &raw, &p.CreatedAt, &p.UpdatedAt, &p.Members); err != nil {
			return nil, err
		}
		p.Permissions = map[string]string{}
		_ = json.Unmarshal(raw, &p.Permissions)
		out = append(out, p)
	}
	return out, rows.Err()
}

// CreateProfile adds a profile.
func (s *Store) CreateProfile(ctx context.Context, tenantID, name, desc string, perms map[string]string) (AccessProfile, error) {
	if err := validProfile(name, desc, perms); err != nil {
		return AccessProfile{}, err
	}
	var n int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM access_profiles WHERE tenant_id=$1`, tenantID).Scan(&n); err != nil {
		return AccessProfile{}, err
	}
	if n >= MaxProfiles {
		return AccessProfile{}, ErrProfileLimit
	}
	raw, _ := json.Marshal(nonNil(perms))
	p := AccessProfile{Name: strings.TrimSpace(name), Description: desc, Permissions: nonNil(perms)}
	err := s.DB.QueryRow(ctx, `INSERT INTO access_profiles (tenant_id, name, description, permissions) VALUES ($1,$2,$3,$4)
		RETURNING id::text, created_at, updated_at`, tenantID, p.Name, desc, raw).Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	return p, uniqueName(err)
}

// UpdateProfile replaces a profile's name, description and permissions.
func (s *Store) UpdateProfile(ctx context.Context, tenantID, id, name, desc string, perms map[string]string) error {
	if err := validProfile(name, desc, perms); err != nil {
		return err
	}
	raw, _ := json.Marshal(nonNil(perms))
	tag, err := s.DB.Exec(ctx, `UPDATE access_profiles SET name=$3, description=$4, permissions=$5, updated_at=now()
		WHERE tenant_id=$1 AND id::text=$2`, tenantID, id, strings.TrimSpace(name), desc, raw)
	if err != nil {
		return uniqueName(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrProfileNotFound
	}
	return nil
}

// DeleteProfile removes a profile; its members go back to their role alone.
func (s *Store) DeleteProfile(ctx context.Context, tenantID, id string) error {
	tag, err := s.DB.Exec(ctx, `DELETE FROM access_profiles WHERE tenant_id=$1 AND id::text=$2`, tenantID, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrProfileNotFound
	}
	return nil
}

// AssignProfile gives a member a profile (profileID "" removes it). Owners
// and admins never hold one.
func (s *Store) AssignProfile(ctx context.Context, tenantID, userID, profileID string) error {
	role, err := s.Role(ctx, tenantID, userID)
	if err != nil {
		return err
	}
	if profileID != "" && (role == RoleOwner || role == RoleAdmin) {
		return ErrProfileManager
	}
	var arg any
	if profileID != "" {
		var ok bool
		if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM access_profiles WHERE tenant_id=$1 AND id::text=$2)`, tenantID, profileID).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrProfileNotFound
		}
		arg = profileID
	}
	_, err = s.DB.Exec(ctx, `UPDATE memberships SET profile_id=$3 WHERE tenant_id=$1 AND user_id=$2`, tenantID, userID, arg)
	return err
}

// MemberProfile is the profile a member holds: name and permissions, or
// ok=false without one.
func (s *Store) MemberProfile(ctx context.Context, tenantID, userID string) (name string, perms map[string]string, ok bool, err error) {
	var raw []byte
	err = s.DB.QueryRow(ctx, `SELECT p.name, p.permissions FROM memberships m JOIN access_profiles p ON p.id = m.profile_id
		WHERE m.tenant_id=$1 AND m.user_id=$2`, tenantID, userID).Scan(&name, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, false, nil
	}
	if err != nil {
		return "", nil, false, err
	}
	perms = map[string]string{}
	_ = json.Unmarshal(raw, &perms)
	return name, perms, true, nil
}

func nonNil(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

func uniqueName(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return ErrProfileName
	}
	return err
}
