package alerts

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
)

var (
	ErrNotFound   = errors.New("alert rule not found")
	ErrLimit      = errors.New("alert rule limit of your plan reached")
	ErrUnknownEnv = errors.New("unknown environment")
)

var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ValidID tells whether id can be a rule id (avoids sending garbage to PostgreSQL).
func ValidID(id string) bool { return uuidRe.MatchString(id) }

// Store persists rules, states and history. Every tenant-facing method takes
// the tenant id and filters by it, so a rule id of another tenant is not found.
type Store struct {
	DB *pgxpool.Pool
	// Limits answers how many alert rules an organization may have. Nil:
	// the community edition, no limit.
	Limits edition.Limits
}

// View is a rule with its current status (nil before the first evaluation).
type View struct {
	Rule
	Status *Status `json:"status"`
}

type Transition struct {
	RuleID   string    `json:"rule_id"`
	RuleName string    `json:"rule_name"`
	Severity string    `json:"severity"`
	From     State     `json:"from"`
	To       State     `json:"to"`
	Value    *float64  `json:"value"`
	At       time.Time `json:"at"`
}

const ruleCols = `r.id::text, r.tenant_id, r.name, r.kind, r.config, r.op, r.threshold, r.window_s, r.for_s,
	r.severity, r.environment, r.enabled, r.muted_until, r.created_at, r.updated_at,
	r.notify_on, coalesce(r.renotify_every_s, 0), r.channel_ids::text[],
	s.state, s.since, s.value, s.message, s.last_eval, s.last_notified_at`

// ErrUnknownChannel: a rule names a channel the account does not have.
var ErrUnknownChannel = ValidationError{Msg: "channel_ids names a channel that does not exist in this account"}

// ErrUnknownSLO: an slo rule names an SLO the account does not have.
var ErrUnknownSLO = ValidationError{Msg: "the SLO does not exist in this account"}

func scanView(row pgx.Row) (View, error) {
	var v View
	var cfg []byte
	var state *string
	var since, last *time.Time
	var msg *string
	var val *float64
	var notified *time.Time
	err := row.Scan(&v.ID, &v.TenantID, &v.Name, &v.Kind, &cfg, &v.Op, &v.Threshold, &v.WindowS, &v.ForS,
		&v.Severity, &v.Environment, &v.Enabled, &v.MutedUntil, &v.CreatedAt, &v.UpdatedAt,
		&v.NotifyOn, &v.RenotifyEveryS, &v.ChannelIDs,
		&state, &since, &val, &msg, &last, &notified)
	if err != nil {
		return v, err
	}
	if err := json.Unmarshal(cfg, &v.Config); err != nil {
		return v, err
	}
	v.ShowDefaults()
	if state != nil {
		v.Status = &Status{State: State(*state), Since: *since, Value: val, Message: *msg, LastEval: *last, LastNotifiedAt: notified}
	}
	return v, nil
}

// ShowDefaults fills in what a rule stored without notify_on or channels
// really does (the kind's default, every channel), for API answers: the
// editor then starts from the actual behaviour.
func (r *Rule) ShowDefaults() {
	if r.NotifyOn == nil {
		r.NotifyOn = DefaultNotifyOn(r.Kind)
	}
	if r.ChannelIDs == nil {
		r.ChannelIDs = []string{}
	}
}

// checkRefs verifies, in the transaction, that the channels and the SLO a
// rule names belong to its tenant.
func checkRefs(ctx context.Context, tx pgx.Tx, r *Rule) error {
	if len(r.ChannelIDs) > 0 {
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM notification_channels WHERE tenant_id=$1 AND id = ANY($2::text[]::uuid[])`,
			r.TenantID, r.ChannelIDs).Scan(&n); err != nil {
			return err
		}
		if n != len(r.ChannelIDs) {
			return ErrUnknownChannel
		}
	}
	if r.Kind == KindSLO {
		var ok bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM slos WHERE tenant_id=$1 AND id=$2)`, r.TenantID, r.Config.SLO).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrUnknownSLO
		}
	}
	return nil
}

// nullIfZero stores "never" as NULL.
func nullIfZero(v int) *int {
	if v == 0 {
		return nil
	}
	return &v
}

func (s *Store) query(ctx context.Context, where string, args ...any) ([]View, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+ruleCols+` FROM alert_rules r LEFT JOIN alert_states s ON s.rule_id = r.id `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []View{}
	for rows.Next() {
		v, err := scanView(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) List(ctx context.Context, tenantID string) ([]View, error) {
	return s.query(ctx, `WHERE r.tenant_id=$1 ORDER BY r.created_at`, tenantID)
}

func (s *Store) Get(ctx context.Context, tenantID, id string) (View, error) {
	if !ValidID(id) {
		return View{}, ErrNotFound
	}
	v, err := s.query(ctx, `WHERE r.tenant_id=$1 AND r.id=$2`, tenantID, id)
	if err != nil {
		return View{}, err
	}
	if len(v) == 0 {
		return View{}, ErrNotFound
	}
	return v[0], nil
}

// Due returns the enabled rules of tenants that still have their backends,
// least recently evaluated first (never evaluated before all): when a
// cycle runs out of time, the rules it did not reach go first next time.
func (s *Store) Due(ctx context.Context) ([]View, error) {
	return s.DueShard(ctx, 0, 1)
}

// DueShard is Due for the tenants of one shard out of shards (by a hash of
// the tenant id, so a tenant's rules stay together).
func (s *Store) DueShard(ctx context.Context, shard, shards int) ([]View, error) {
	return s.query(ctx, `JOIN tenants t ON t.id = r.tenant_id
		WHERE r.enabled AND t.status IN ('active','grace')
		  AND ((hashtext(r.tenant_id) & 2147483647) % $2) = $1
		ORDER BY s.last_eval NULLS FIRST, r.id`, shard, max(shards, 1))
}

// Shard is the rule source of one shard (cmd/alerter): Due is DueShard.
type Shard struct {
	*Store
	N, Of int
}

func (s Shard) Due(ctx context.Context) ([]View, error) { return s.DueShard(ctx, s.N, s.Of) }

func checkEnv(ctx context.Context, tx pgx.Tx, r *Rule) error {
	if r.Environment == "" {
		return nil
	}
	var ok bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM environments WHERE tenant_id=$1 AND name=$2)`,
		r.TenantID, r.Environment).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrUnknownEnv
	}
	return nil
}

// Create validates the rule and enforces the plan limit under a tenant row lock.
func (s *Store) Create(ctx context.Context, r *Rule) error {
	if err := r.Validate(); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return CreateTx(ctx, tx, s.Limits, r) })
}

// CreateTx is Create inside the caller's transaction (configuration as code
// applies a whole document in one). r must already be validated.
func CreateTx(ctx context.Context, tx pgx.Tx, lim edition.Limits, r *Rule) error {
	a := edition.Account{ID: r.TenantID, Own: true}
	err := tx.QueryRow(ctx, `SELECT plan_id, kind, events_enabled FROM tenants WHERE id=$1 FOR UPDATE`, r.TenantID).Scan(&a.Plan, &a.Kind, &a.EventsEnabled)
	if err != nil {
		return err
	}
	q, err := edition.QuotaOf(ctx, lim, a)
	if err != nil {
		return err
	}
	max := q.AlertRules // 0: no limit
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM alert_rules WHERE tenant_id=$1`, r.TenantID).Scan(&n); err != nil {
		return err
	}
	if max > 0 && n >= max {
		return ErrLimit
	}
	if err := checkEnv(ctx, tx, r); err != nil {
		return err
	}
	if err := checkRefs(ctx, tx, r); err != nil {
		return err
	}
	err = tx.QueryRow(ctx, `INSERT INTO alert_rules (tenant_id, name, kind, config, op, threshold, window_s, for_s, severity, environment, enabled,
				notify_on, renotify_every_s, channel_ids)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::text[]::uuid[]) RETURNING id::text, created_at, updated_at`,
		r.TenantID, r.Name, string(r.Kind), r.Config.JSON(), r.Op, r.Threshold, r.WindowS, r.ForS, r.Severity, r.Environment, r.Enabled,
		r.NotifyOn, nullIfZero(r.RenotifyEveryS), r.ChannelIDs).
		Scan(&r.ID, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return err
	}
	if err := saveHeartbeat(ctx, tx, r); err != nil {
		return err
	}
	return audit.InTx(ctx, tx, r.ID)
}

// saveHeartbeat keeps the heartbeats row of a heartbeat rule in step with it,
// preserving last_ping_at when only the rule changed.
func saveHeartbeat(ctx context.Context, tx pgx.Tx, r *Rule) error {
	if r.Kind != KindHeartbeat {
		_, err := tx.Exec(ctx, `DELETE FROM heartbeats WHERE rule_id=$1`, r.ID)
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO heartbeats (rule_id, tenant_id, slug) VALUES ($1,$2,$3)
		ON CONFLICT (rule_id) DO UPDATE SET slug=excluded.slug`, r.ID, r.TenantID, r.Config.Heartbeat)
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return ErrSlugTaken
	}
	return err
}

// Update replaces a rule and resets its state, so the new definition starts clean.
func (s *Store) Update(ctx context.Context, r *Rule) error {
	if !ValidID(r.ID) {
		return ErrNotFound
	}
	if err := r.Validate(); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return UpdateTx(ctx, tx, r) })
}

// UpdateTx is Update inside the caller's transaction. r must already be
// validated.
func UpdateTx(ctx context.Context, tx pgx.Tx, r *Rule) error {
	if !ValidID(r.ID) {
		return ErrNotFound
	}
	if err := checkEnv(ctx, tx, r); err != nil {
		return err
	}
	if err := checkRefs(ctx, tx, r); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE alert_rules SET name=$3, kind=$4, config=$5, op=$6, threshold=$7, window_s=$8, for_s=$9,
			severity=$10, environment=$11, enabled=$12, notify_on=$13, renotify_every_s=$14, channel_ids=$15::text[]::uuid[],
			updated_at=now() WHERE tenant_id=$1 AND id=$2`,
		r.TenantID, r.ID, r.Name, string(r.Kind), r.Config.JSON(), r.Op, r.Threshold, r.WindowS, r.ForS, r.Severity, r.Environment, r.Enabled,
		r.NotifyOn, nullIfZero(r.RenotifyEveryS), r.ChannelIDs)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err := saveHeartbeat(ctx, tx, r); err != nil {
		return err
	}
	// The edited rule is evaluated from scratch; one that was firing is
	// closed in the history, or its incident would never end there.
	if _, err := tx.Exec(ctx, `INSERT INTO alert_history (rule_id, tenant_id, from_state, to_state, value)
			SELECT rule_id, $2, state, 'ok', value FROM alert_states WHERE rule_id=$1 AND state='firing'`, r.ID, r.TenantID); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM alert_states WHERE rule_id=$1`, r.ID); err != nil {
		return err
	}
	return audit.InTx(ctx, tx, r.ID)
}

func (s *Store) Delete(ctx context.Context, tenantID, id string) error {
	return DeleteIn(ctx, s.DB, tenantID, id)
}

// Execer is a pool or a transaction.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// DeleteIn deletes a rule with db (the pool, or the caller's transaction).
func DeleteIn(ctx context.Context, db Execer, tenantID, id string) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	tag, err := db.Exec(ctx, `DELETE FROM alert_rules WHERE tenant_id=$1 AND id=$2`, tenantID, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// RuleRef names a rule removed with the object it watched.
type RuleRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// DeleteRulesFor deletes, inside tx, the tenant's rules that watch one
// probe (KindProbe) or SLO (KindSLO), so deleting that object does not leave
// rules in "no data" forever (QA 2026-11). Their state and history go with
// them (ON DELETE CASCADE).
func DeleteRulesFor(ctx context.Context, tx pgx.Tx, tenantID string, kind Kind, ref string) ([]RuleRef, error) {
	var field string
	switch kind {
	case KindProbe:
		field = "probe"
	case KindSLO:
		field = "slo"
	default:
		return nil, errors.New("only probe and slo rules reference another object")
	}
	rows, err := tx.Query(ctx, `DELETE FROM alert_rules WHERE tenant_id=$1 AND kind=$2 AND config->>'`+field+`' = $3
		RETURNING id::text, name`, tenantID, string(kind), ref)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (RuleRef, error) {
		var r RuleRef
		err := row.Scan(&r.ID, &r.Name)
		return r, err
	})
	if out == nil {
		out = []RuleRef{}
	}
	return out, err
}

// History returns the latest transitions of the tenant, optionally of one rule.
func (s *Store) History(ctx context.Context, tenantID, ruleID string, limit int) ([]Transition, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	q := `SELECT h.rule_id::text, r.name, r.severity, h.from_state, h.to_state, h.value, h.at
		FROM alert_history h JOIN alert_rules r ON r.id = h.rule_id WHERE h.tenant_id=$1`
	args := []any{tenantID}
	if ruleID != "" {
		if !ValidID(ruleID) {
			return nil, ErrNotFound
		}
		q += ` AND h.rule_id=$2`
		args = append(args, ruleID)
	}
	rows, err := s.DB.Query(ctx, q+` ORDER BY h.at DESC, h.id DESC LIMIT `+strconv.Itoa(limit), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Transition{}
	for rows.Next() {
		var t Transition
		if err := rows.Scan(&t.RuleID, &t.RuleName, &t.Severity, &t.From, &t.To, &t.Value, &t.At); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// Save persists the new status; a state change also writes history. The
// update is conditional on the rule still existing (it may be deleted while
// being evaluated) and on not being older than what is stored.
func (s *Store) Save(ctx context.Context, r *Rule, prev *Status, next Status) error {
	from := OK
	if prev != nil {
		from = prev.State
		next.LastNotifiedAt = prev.LastNotifiedAt
	}
	// Notifications (docs/notifications.md) go out in this same transaction
	// (outbox); Notification says which.
	transition := Notification(r, prev, next)
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		// A muted rule records its transitions (history below) but tells no
		// one. Read in this transaction: the engine's copy of the rule may be
		// older.
		muted := false
		if transition != "" {
			if err := tx.QueryRow(ctx, `SELECT coalesce(muted_until > $2, false) FROM alert_rules WHERE id=$1`, r.ID, next.LastEval).Scan(&muted); err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return nil // deleted while being evaluated
				}
				return err
			}
		}
		announce := transition != "" && !muted
		switch {
		case next.State == OK:
			next.LastNotifiedAt = nil
		case announce && transition != TransitionResolved:
			at := next.LastEval
			next.LastNotifiedAt = &at
		}
		tag, err := tx.Exec(ctx, `INSERT INTO alert_states (rule_id, state, value, since, last_eval, message, last_notified_at)
			SELECT id, $2, $3, $4, $5, $6, $7 FROM alert_rules WHERE id=$1 AND updated_at <= $5
			ON CONFLICT (rule_id) DO UPDATE SET state=$2, value=$3, since=$4, last_eval=$5, message=$6, last_notified_at=$7
			WHERE alert_states.last_eval <= $5`,
			r.ID, string(next.State), next.Value, next.Since, next.LastEval, next.Message, next.LastNotifiedAt)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		if from != next.State {
			_, err = tx.Exec(ctx, `INSERT INTO alert_history (rule_id, tenant_id, from_state, to_state, value, at) VALUES ($1,$2,$3,$4,$5,$6)`,
				r.ID, r.TenantID, string(from), string(next.State), next.Value, next.LastEval)
			if err != nil {
				return err
			}
		}
		if !announce {
			return nil
		}
		return notify.EnqueueTo(ctx, tx, r.TenantID, eventOf(r, transition, next), r.ChannelIDs)
	})
}

// eventOf is the notification of a transition: the rule as it is now.
func eventOf(r *Rule, transition string, next Status) notify.Event {
	e := notify.Event{
		Transition: transition, RuleID: r.ID, RuleName: r.Name, RuleKind: string(r.Kind),
		Severity: r.Severity, Environment: r.Environment, Op: r.Op, Threshold: r.Threshold,
		WindowS: r.WindowS, Value: next.Value, Message: next.Message, At: next.LastEval,
	}
	if transition == TransitionNoData || transition == TransitionError {
		e.Value = nil // a value left from the last good evaluation would mislead
	}
	if transition == TransitionStillFiring {
		since := next.Since
		e.Since = &since
	}
	if r.Kind == KindSLO {
		// The SLO's own windows apply; the message names them.
		e.WindowS = 0
	}
	return e
}

// MaxMute is the longest a rule can be muted in one go.
const MaxMute = 30 * 24 * time.Hour

// Mute holds back the rule's notifications until `until` (nil unmutes). It
// does not touch updated_at: an evaluation in flight still saves its state.
func (s *Store) Mute(ctx context.Context, tenantID, id string, until *time.Time) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	tag, err := s.DB.Exec(ctx, `UPDATE alert_rules SET muted_until=$3 WHERE tenant_id=$1 AND id=$2`, tenantID, id, until)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// Prune keeps history bounded, in batches (index alert_history_at_brin).
func (s *Store) Prune(ctx context.Context, keep time.Duration) error {
	_, err := db.DeleteBefore(ctx, s.DB, "alert_history", "at", "", time.Now().Add(-keep), 5000, 40)
	return err
}

// Lock takes the cluster-wide evaluator lock of shard 0 of 1.
func (s *Store) Lock(ctx context.Context) (release func(), ok bool, err error) {
	return s.LockShard(ctx, 0, 1)
}

// LockShard takes the evaluator lock of one shard on a dedicated
// connection; only the holder evaluates the shard, so several alerter
// replicas never double-write.
func (s *Store) LockShard(ctx context.Context, shard, shards int) (release func(), ok bool, err error) {
	return db.TryLock(ctx, s.DB, ShardJob(shard, shards))
}

// Claim reports whether this replica should evaluate the shard now: at
// most once per every across the replicas (db.Claim), whatever their
// tickers' phase.
func (s *Store) Claim(ctx context.Context, shard, shards int, every time.Duration) (bool, error) {
	return db.Claim(ctx, s.DB, ShardJob(shard, shards), every)
}

// ShardJob names a shard's lock and its job_runs row.
func ShardJob(shard, shards int) string {
	return "alerter:" + strconv.Itoa(shard) + "/" + strconv.Itoa(max(shards, 1))
}
