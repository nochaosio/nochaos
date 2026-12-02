package notify

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
)

// Channel is a notification destination as the API shows it: never the URL.
type Channel struct {
	ID          string     `json:"id"`
	Kind        Kind       `json:"kind"`
	Name        string     `json:"name"`
	URLHint     string     `json:"url_hint"`
	MinSeverity string     `json:"min_severity"`
	Environment string     `json:"environment"`
	Enabled     bool       `json:"enabled"`
	LastSentAt  *time.Time `json:"last_sent_at"`
	LastError   string     `json:"last_error"`
	LastErrorAt *time.Time `json:"last_error_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

// MaxChannels bounds the channels of one account.
const MaxChannels = 20

var (
	ErrNotFound  = errors.New("channel not found")
	ErrDuplicate = errors.New("a channel with this name already exists")
	ErrTooMany   = errors.New("an account can have at most 20 notification channels")
)

type Store struct {
	DB     *pgxpool.Pool
	Cipher *Cipher
}

const channelCols = `id, kind, name, url_hint, min_severity, environment, enabled, last_sent_at, last_error, last_error_at, created_at, updated_at`

func scanChannel(row pgx.Row) (Channel, error) {
	var c Channel
	err := row.Scan(&c.ID, &c.Kind, &c.Name, &c.URLHint, &c.MinSeverity, &c.Environment, &c.Enabled, &c.LastSentAt, &c.LastError, &c.LastErrorAt, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

func (s *Store) List(ctx context.Context, tenant string) ([]Channel, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+channelCols+` FROM notification_channels WHERE tenant_id=$1 ORDER BY name`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		c, err := scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) Get(ctx context.Context, tenant, id string) (Channel, error) {
	return scanChannel(s.DB.QueryRow(ctx, `SELECT `+channelCols+` FROM notification_channels WHERE tenant_id=$1 AND id=$2`, tenant, id))
}

func uniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

// Create stores a channel; webhook must already be validated (ValidateURL).
func (s *Store) Create(ctx context.Context, tenant string, c *Channel, webhook string) error {
	if _, err := s.Cipher.Seal(tenant, c.Kind, webhook); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return s.CreateTx(ctx, tx, tenant, c, webhook) })
}

// CreateTx is Create inside the caller's transaction (configuration as code).
func (s *Store) CreateTx(ctx context.Context, tx pgx.Tx, tenant string, c *Channel, webhook string) error {
	sealed, err := s.Cipher.Seal(tenant, c.Kind, webhook)
	if err != nil {
		return err
	}
	{
		// Serialize creations of one account so the count check holds.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE`, tenant); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM notification_channels WHERE tenant_id=$1`, tenant).Scan(&n); err != nil {
			return err
		}
		if n >= MaxChannels {
			return ErrTooMany
		}
		err := tx.QueryRow(ctx, `INSERT INTO notification_channels (tenant_id, kind, name, url_enc, url_hint, min_severity, environment, enabled)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING `+channelCols,
			tenant, c.Kind, c.Name, sealed, Hint(webhook), c.MinSeverity, c.Environment, c.Enabled).
			Scan(&c.ID, &c.Kind, &c.Name, &c.URLHint, &c.MinSeverity, &c.Environment, &c.Enabled, &c.LastSentAt, &c.LastError, &c.LastErrorAt, &c.CreatedAt, &c.UpdatedAt)
		if uniqueViolation(err) {
			return ErrDuplicate
		}
		if err != nil {
			return err
		}
		return audit.InTx(ctx, tx, c.ID)
	}
}

// Update changes a channel; an empty webhook keeps the stored URL.
func (s *Store) Update(ctx context.Context, tenant string, c *Channel, webhook string) error {
	return s.UpdateIn(ctx, s.DB, tenant, c, webhook)
}

// UpdateIn is Update with the pool or the caller's transaction.
func (s *Store) UpdateIn(ctx context.Context, db interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}, tenant string, c *Channel, webhook string) error {
	var sealed []byte
	var hint *string
	if webhook != "" {
		var err error
		if sealed, err = s.Cipher.Seal(tenant, c.Kind, webhook); err != nil {
			return err
		}
		h := Hint(webhook)
		hint = &h
	}
	// The kind is fixed at creation (the URL is sealed with it).
	err := db.QueryRow(ctx, `UPDATE notification_channels SET name=$3, min_severity=$4, environment=$5, enabled=$6,
			url_enc=COALESCE($7, url_enc), url_hint=COALESCE($8, url_hint),
			last_error=CASE WHEN $7::bytea IS NULL THEN last_error ELSE '' END, updated_at=now()
		WHERE tenant_id=$1 AND id=$2 RETURNING `+channelCols,
		tenant, c.ID, c.Name, c.MinSeverity, c.Environment, c.Enabled, sealed, hint).
		Scan(&c.ID, &c.Kind, &c.Name, &c.URLHint, &c.MinSeverity, &c.Environment, &c.Enabled, &c.LastSentAt, &c.LastError, &c.LastErrorAt, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if uniqueViolation(err) {
		return ErrDuplicate
	}
	return err
}

// Delete removes a channel and takes it out of the rules routed to it. A
// rule whose last routed channel goes back to every channel (NULL): an alert
// is never silenced by deleting a channel.
func (s *Store) Delete(ctx context.Context, tenant, id string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return DeleteTx(ctx, tx, tenant, id) })
}

// DeleteTx is Delete inside the caller's transaction.
func DeleteTx(ctx context.Context, tx pgx.Tx, tenant, id string) error {
	tag, err := tx.Exec(ctx, `DELETE FROM notification_channels WHERE tenant_id=$1 AND id=$2`, tenant, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	_, err = tx.Exec(ctx, `UPDATE alert_rules SET channel_ids = NULLIF(array_remove(channel_ids, $2::uuid), '{}')
		WHERE tenant_id=$1 AND $2::uuid = ANY(channel_ids)`, tenant, id)
	return err
}

// Webhook decrypts a channel's URL.
func (s *Store) Webhook(ctx context.Context, tenant, id string) (Kind, string, error) {
	var kind Kind
	var sealed []byte
	err := s.DB.QueryRow(ctx, `SELECT kind, url_enc FROM notification_channels WHERE tenant_id=$1 AND id=$2`, tenant, id).Scan(&kind, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", ErrNotFound
	}
	if err != nil {
		return "", "", err
	}
	u, err := s.Cipher.Open(tenant, kind, sealed)
	return kind, u, err
}

// Record keeps the channel's last outcome for the portal.
func (s *Store) Record(ctx context.Context, tenant, id string, sendErr error) error {
	if sendErr == nil {
		_, err := s.DB.Exec(ctx, `UPDATE notification_channels SET last_sent_at=now(), last_error='' WHERE tenant_id=$1 AND id=$2`, tenant, id)
		return err
	}
	_, err := s.DB.Exec(ctx, `UPDATE notification_channels SET last_error=$3, last_error_at=now() WHERE tenant_id=$1 AND id=$2`, tenant, id, truncate(sendErr.Error(), 500))
	return err
}

// Enqueue writes, inside the caller's transaction, one outbox row per enabled
// channel of the tenant that takes this severity and environment.
func Enqueue(ctx context.Context, tx pgx.Tx, tenant string, e Event) error {
	return EnqueueTo(ctx, tx, tenant, e, nil)
}

// EnqueueTo is Enqueue limited to the channels a rule routes to: channelIDs
// empty means every channel (as Enqueue); otherwise the channel must be one
// of them and still pass its own severity and environment filters.
func EnqueueTo(ctx context.Context, tx pgx.Tx, tenant string, e Event, channelIDs []string) error {
	payload, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if len(channelIDs) == 0 {
		channelIDs = nil
	}
	_, err = tx.Exec(ctx, `INSERT INTO notification_outbox (tenant_id, channel_id, rule_id, transition, payload)
		SELECT $1, c.id, NULLIF($2,'')::uuid, $3, $4 FROM notification_channels c
		WHERE c.tenant_id=$1 AND c.enabled
		  AND (CASE c.min_severity WHEN 'critical' THEN 2 WHEN 'warning' THEN 1 ELSE 0 END) <= $5
		  AND (c.environment = '' OR $6 = '' OR c.environment = $6)
		  AND ($7::text[] IS NULL OR c.id::text = ANY($7::text[]))`,
		tenant, e.RuleID, e.Transition, payload, SeverityRank(e.Severity), e.Environment, channelIDs)
	return err
}
