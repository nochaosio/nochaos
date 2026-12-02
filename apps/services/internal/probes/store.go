package probes

import (
	"context"
	"encoding/json"
	"errors"
	"math/rand/v2"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

var (
	ErrNotFound    = errors.New("not found")
	ErrLimit       = ValidationError{Msg: "probe limit of your plan reached"}
	ErrNameTaken   = ValidationError{Msg: "a probe with this name already exists"}
	ErrModuleTaken = ValidationError{Msg: "a module with this name already exists"}
	ErrModuleInUse = ValidationError{Msg: "the module is used by probes; point them at another module first"}
)

var (
	envName   = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	labelKey  = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,62}$`)
	uuidRe    = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	maxLabels = 16
)

// ValidID reports whether id looks like a probe or module id.
func ValidID(id string) bool { return uuidRe.MatchString(id) }

// Probe is one target checked on a schedule.
type Probe struct {
	ID          string            `json:"id"`
	TenantID    string            `json:"-"`
	Name        string            `json:"name"`
	Target      string            `json:"target"`
	Module      string            `json:"module"`
	IntervalS   int               `json:"interval_s"`
	TimeoutS    int               `json:"timeout_s"`
	Environment string            `json:"environment"`
	Labels      map[string]string `json:"labels"`
	Enabled     bool              `json:"enabled"`
	CreatedAt   time.Time         `json:"created_at"`
	UpdatedAt   time.Time         `json:"updated_at"`
	// Summary of the newest result.
	LastRunAt      *time.Time `json:"last_run_at"`
	LastSuccess    *bool      `json:"last_success"`
	LastDurationMs *float64   `json:"last_duration_ms"`
	LastStatus     *int       `json:"last_status"`
	LastError      string     `json:"last_error"`
	LastCertExpiry *time.Time `json:"last_cert_expiry"`
	Failures       int        `json:"failures"`
	StateSince     *time.Time `json:"state_since"`
	NextRunAt      time.Time  `json:"next_run_at"`
}

// Limits are what the plan allows.
type Limits struct {
	MaxProbes    int `json:"max_probes"`
	MinIntervalS int `json:"min_interval_s"`
}

// Validate checks the user-set fields of a probe against its module's
// prober and the plan.
func (p *Probe) Validate(prober Prober, lim Limits) error {
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" || len(p.Name) > 100 {
		return invalid("name must have 1 to 100 characters")
	}
	t, err := CheckTarget(prober, p.Target)
	if err != nil {
		return err
	}
	p.Target = t
	if p.IntervalS == 0 {
		p.IntervalS = 60
	}
	if p.IntervalS < lim.MinIntervalS || p.IntervalS > 86400 {
		return invalid("interval must be between %d s (your plan's minimum) and 86400 s", lim.MinIntervalS)
	}
	if p.TimeoutS == 0 {
		p.TimeoutS = 10
	}
	if p.TimeoutS < 1 || p.TimeoutS > 60 {
		return invalid("timeout must be between 1 and 60 s")
	}
	if p.TimeoutS >= p.IntervalS {
		return invalid("timeout must be shorter than the interval")
	}
	if p.Environment != "" && !envName.MatchString(p.Environment) {
		return invalid("invalid environment")
	}
	if p.Labels == nil {
		p.Labels = map[string]string{}
	}
	if len(p.Labels) > maxLabels {
		return invalid("at most %d labels", maxLabels)
	}
	for k, v := range p.Labels {
		if !labelKey.MatchString(k) || len(v) > 200 {
			return invalid("label %q: keys are letters, digits and _, values up to 200 characters", k)
		}
	}
	return nil
}

// Store persists modules, probes and results. Every tenant-facing method
// takes the tenant id and scopes by it.
type Store struct {
	DB *pgxpool.Pool
	// Limits answers how many probes an organization may run and how often.
	// Nil: the community edition (no limit on the count, 30 s minimum).
	Quotas edition.Limits
}

// --- modules

// Modules returns the built-in modules followed by the account's own.
func (s *Store) Modules(ctx context.Context, tenantID string) ([]Module, error) {
	out := append([]Module{}, Builtins...)
	rows, err := s.DB.Query(ctx, `SELECT id::text, name, description, prober, config FROM probe_modules WHERE tenant_id=$1 ORDER BY name`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		m, err := scanModule(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func scanModule(row pgx.Row) (Module, error) {
	var m Module
	var raw []byte
	var prober string
	if err := row.Scan(&m.ID, &m.Name, &m.Description, &prober, &raw); err != nil {
		return m, err
	}
	m.Prober = Prober(prober)
	_ = json.Unmarshal(raw, &m.Config)
	return m, nil
}

// Querier is the pool or a transaction: the *Tx functions below run inside
// the caller's transaction (configuration as code applies a whole document
// in one).
type Querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Module resolves a module name for the tenant: built-in or custom.
func (s *Store) Module(ctx context.Context, tenantID, name string) (Module, error) {
	return moduleIn(ctx, s.DB, tenantID, name)
}

func moduleIn(ctx context.Context, q Querier, tenantID, name string) (Module, error) {
	if m, ok := Builtin(name); ok {
		return m, nil
	}
	m, err := scanModule(q.QueryRow(ctx, `SELECT id::text, name, description, prober, config FROM probe_modules WHERE tenant_id=$1 AND name=$2`, tenantID, name))
	if errors.Is(err, pgx.ErrNoRows) {
		return Module{}, ErrNotFound
	}
	return m, err
}

// ModuleByID returns a custom module.
func (s *Store) ModuleByID(ctx context.Context, tenantID, id string) (Module, error) {
	return moduleByIDIn(ctx, s.DB, tenantID, id)
}

func moduleByIDIn(ctx context.Context, q Querier, tenantID, id string) (Module, error) {
	if !ValidID(id) {
		return Module{}, ErrNotFound
	}
	m, err := scanModule(q.QueryRow(ctx, `SELECT id::text, name, description, prober, config FROM probe_modules WHERE tenant_id=$1 AND id=$2`, tenantID, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Module{}, ErrNotFound
	}
	return m, err
}

const maxModules = 100

func uniqueViolation(err error) bool {
	var pe *pgconn.PgError
	return errors.As(err, &pe) && pe.Code == "23505"
}

// CreateModule stores a validated custom module.
func (s *Store) CreateModule(ctx context.Context, tenantID string, m *Module) error {
	if err := m.Validate(); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return CreateModuleTx(ctx, tx, tenantID, m) })
}

// CreateModuleTx is CreateModule inside the caller's transaction; m must
// already be validated.
func CreateModuleTx(ctx context.Context, tx pgx.Tx, tenantID string, m *Module) error {
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM probe_modules WHERE tenant_id=$1`, tenantID).Scan(&n); err != nil {
		return err
	}
	if n >= maxModules {
		return invalid("at most %d custom modules", maxModules)
	}
	cfg, _ := json.Marshal(m.Config)
	err := tx.QueryRow(ctx, `INSERT INTO probe_modules (tenant_id, name, description, prober, config) VALUES ($1,$2,$3,$4,$5) RETURNING id::text`,
		tenantID, m.Name, m.Description, string(m.Prober), cfg).Scan(&m.ID)
	if uniqueViolation(err) {
		return ErrModuleTaken
	}
	return err
}

// UpdateModule replaces a custom module. Renaming it renames the module of
// its probes; changing the prober is refused while probes use it (their
// targets were validated for the old one).
func (s *Store) UpdateModule(ctx context.Context, tenantID string, m *Module) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return UpdateModuleTx(ctx, tx, tenantID, m) })
}

// UpdateModuleTx is UpdateModule inside the caller's transaction. Secrets
// sent back as the Secret placeholder keep their stored value.
func UpdateModuleTx(ctx context.Context, tx pgx.Tx, tenantID string, m *Module) error {
	prev, err := moduleByIDIn(ctx, tx, tenantID, m.ID)
	if err != nil {
		return err
	}
	m.KeepSecrets(prev)
	if err := m.Validate(); err != nil {
		return err
	}
	var used int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM probes WHERE tenant_id=$1 AND module=$2`, tenantID, prev.Name).Scan(&used); err != nil {
		return err
	}
	if used > 0 && m.Prober != prev.Prober {
		return invalid("the module is used by %d probes: its prober cannot change", used)
	}
	cfg, _ := json.Marshal(m.Config)
	tag, err := tx.Exec(ctx, `UPDATE probe_modules SET name=$3, description=$4, prober=$5, config=$6, updated_at=now() WHERE tenant_id=$1 AND id=$2`,
		tenantID, m.ID, m.Name, m.Description, string(m.Prober), cfg)
	if uniqueViolation(err) {
		return ErrModuleTaken
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if m.Name != prev.Name {
		_, err = tx.Exec(ctx, `UPDATE probes SET module=$3, updated_at=now() WHERE tenant_id=$1 AND module=$2`, tenantID, prev.Name, m.Name)
	}
	return err
}

// DeleteModule deletes a custom module no probe uses.
func (s *Store) DeleteModule(ctx context.Context, tenantID, id string) error {
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return DeleteModuleTx(ctx, tx, tenantID, id) })
}

// DeleteModuleTx is DeleteModule inside the caller's transaction.
func DeleteModuleTx(ctx context.Context, tx pgx.Tx, tenantID, id string) error {
	m, err := moduleByIDIn(ctx, tx, tenantID, id)
	if err != nil {
		return err
	}
	var used int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM probes WHERE tenant_id=$1 AND module=$2`, tenantID, m.Name).Scan(&used); err != nil {
		return err
	}
	if used > 0 {
		return ErrModuleInUse
	}
	_, err = tx.Exec(ctx, `DELETE FROM probe_modules WHERE tenant_id=$1 AND id=$2`, tenantID, id)
	return err
}

// ModuleUsage counts the probes of each module name.
func (s *Store) ModuleUsage(ctx context.Context, tenantID string) (map[string]int, error) {
	rows, err := s.DB.Query(ctx, `SELECT module, count(*) FROM probes WHERE tenant_id=$1 GROUP BY module`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var name string
		var n int
		if err := rows.Scan(&name, &n); err != nil {
			return nil, err
		}
		out[name] = n
	}
	return out, rows.Err()
}

// --- probes

const probeCols = `id::text, name, target, module, interval_s, timeout_s, environment, labels, enabled, created_at, updated_at,
	last_run_at, last_success, last_duration_ms, last_status, last_error, last_cert_expiry, failures, state_since, next_run_at`

func scanProbe(row pgx.Row) (Probe, error) {
	var p Probe
	var labels []byte
	err := row.Scan(&p.ID, &p.Name, &p.Target, &p.Module, &p.IntervalS, &p.TimeoutS, &p.Environment, &labels, &p.Enabled, &p.CreatedAt, &p.UpdatedAt,
		&p.LastRunAt, &p.LastSuccess, &p.LastDurationMs, &p.LastStatus, &p.LastError, &p.LastCertExpiry, &p.Failures, &p.StateSince, &p.NextRunAt)
	if err != nil {
		return p, err
	}
	p.Labels = map[string]string{}
	_ = json.Unmarshal(labels, &p.Labels)
	return p, nil
}

// List returns the tenant's probes by name.
func (s *Store) List(ctx context.Context, tenantID string) ([]Probe, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+probeCols+` FROM probes WHERE tenant_id=$1 ORDER BY lower(name)`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Probe{}
	for rows.Next() {
		p, err := scanProbe(rows)
		if err != nil {
			return nil, err
		}
		p.TenantID = tenantID
		out = append(out, p)
	}
	return out, rows.Err()
}

// Get returns one probe of the tenant.
func (s *Store) Get(ctx context.Context, tenantID, id string) (Probe, error) {
	return getIn(ctx, s.DB, tenantID, id)
}

func getIn(ctx context.Context, q Querier, tenantID, id string) (Probe, error) {
	if !ValidID(id) {
		return Probe{}, ErrNotFound
	}
	p, err := scanProbe(q.QueryRow(ctx, `SELECT `+probeCols+` FROM probes WHERE tenant_id=$1 AND id=$2`, tenantID, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Probe{}, ErrNotFound
	}
	p.TenantID = tenantID
	return p, err
}

// Limits reads the plan's probe limits: as many probes as alert rules, and a
// 30 s minimum interval (60 s on the entry plans).
func (s *Store) Limits(ctx context.Context, tenantID string) (Limits, error) {
	return limitsIn(ctx, s.DB, s.Quotas, tenantID)
}

// DefaultMinIntervalS is the shortest probe interval when the edition's
// Limits sets none: a technical guard on the prober.
const DefaultMinIntervalS = 30

// limitsIn asks the edition's Limits (lim) about the tenant. MaxProbes 0
// means no limit.
func limitsIn(ctx context.Context, q Querier, lim edition.Limits, tenantID string) (Limits, error) {
	a, err := accountIn(ctx, q, tenantID)
	if err != nil {
		return Limits{}, err
	}
	quota, err := edition.QuotaOf(ctx, lim, a)
	if err != nil {
		return Limits{}, err
	}
	l := Limits{MaxProbes: quota.MaxProbes, MinIntervalS: quota.MinProbeIntervalS}
	if l.MinIntervalS <= 0 {
		l.MinIntervalS = DefaultMinIntervalS
	}
	return l, nil
}

// accountIn reads what the edition's Limits needs about a tenant.
func accountIn(ctx context.Context, q Querier, tenantID string) (edition.Account, error) {
	a := edition.Account{ID: tenantID, Own: true}
	err := q.QueryRow(ctx, `SELECT plan_id, kind, events_enabled FROM tenants WHERE id=$1`, tenantID).Scan(&a.Plan, &a.Kind, &a.EventsEnabled)
	return a, err
}

func checkEnv(ctx context.Context, tx pgx.Tx, tenantID, env string) error {
	if env == "" {
		return nil
	}
	var ok bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM environments WHERE tenant_id=$1 AND name=$2)`, tenantID, env).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return invalid("environment %q does not exist", env)
	}
	return nil
}

// validateIn resolves the probe's module and the plan limits with q and
// validates the probe against them.
func validateIn(ctx context.Context, q Querier, lim edition.Limits, p *Probe) error {
	m, err := moduleIn(ctx, q, p.TenantID, p.Module)
	if errors.Is(err, ErrNotFound) {
		return invalid("module %q does not exist", p.Module)
	}
	if err != nil {
		return err
	}
	l, err := limitsIn(ctx, q, lim, p.TenantID)
	if err != nil {
		return err
	}
	return p.Validate(m.Prober, l)
}

// Create validates and stores a probe. The first run is spread over the
// interval, so probes created together do not fire together.
func (s *Store) Create(ctx context.Context, p *Probe) error {
	if err := validateIn(ctx, s.DB, s.Quotas, p); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return CreateTx(ctx, tx, s.Quotas, p) })
}

// CreateTx is Create inside the caller's transaction (the module may have
// been created earlier in it).
func CreateTx(ctx context.Context, tx pgx.Tx, lim edition.Limits, p *Probe) error {
	if err := validateIn(ctx, tx, lim, p); err != nil {
		return err
	}
	l, err := limitsIn(ctx, tx, lim, p.TenantID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE`, p.TenantID); err != nil {
		return err
	}
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM probes WHERE tenant_id=$1`, p.TenantID).Scan(&n); err != nil {
		return err
	}
	if l.MaxProbes > 0 && n >= l.MaxProbes {
		return ErrLimit
	}
	if err := checkEnv(ctx, tx, p.TenantID, p.Environment); err != nil {
		return err
	}
	labels, _ := json.Marshal(p.Labels)
	first := time.Duration(rand.Int64N(int64(min(p.IntervalS, 30)) * int64(time.Second))) //nolint:gosec // jitter of the first run, not a secret
	err = tx.QueryRow(ctx, `INSERT INTO probes (tenant_id, name, target, module, interval_s, timeout_s, environment, labels, enabled, next_run_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(secs => $10::double precision)) RETURNING `+probeCols,
		p.TenantID, p.Name, p.Target, p.Module, p.IntervalS, p.TimeoutS, p.Environment, labels, p.Enabled, first.Seconds()).
		Scan(&p.ID, &p.Name, &p.Target, &p.Module, &p.IntervalS, &p.TimeoutS, &p.Environment, new([]byte), &p.Enabled, &p.CreatedAt, &p.UpdatedAt,
			&p.LastRunAt, &p.LastSuccess, &p.LastDurationMs, &p.LastStatus, &p.LastError, &p.LastCertExpiry, &p.Failures, &p.StateSince, &p.NextRunAt)
	if uniqueViolation(err) {
		return ErrNameTaken
	}
	return err
}

// Update replaces the user-set fields. A changed target or module resets
// the summary: the history of the old check would describe something else.
func (s *Store) Update(ctx context.Context, p *Probe) error {
	if _, err := s.Get(ctx, p.TenantID, p.ID); err != nil {
		return err
	}
	if err := validateIn(ctx, s.DB, s.Quotas, p); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error { return UpdateTx(ctx, tx, s.Quotas, p) })
}

// UpdateTx is Update inside the caller's transaction.
func UpdateTx(ctx context.Context, tx pgx.Tx, lim edition.Limits, p *Probe) error {
	prev, err := getIn(ctx, tx, p.TenantID, p.ID)
	if err != nil {
		return err
	}
	if err := validateIn(ctx, tx, lim, p); err != nil {
		return err
	}
	reset := prev.Target != p.Target || prev.Module != p.Module
	if err := checkEnv(ctx, tx, p.TenantID, p.Environment); err != nil {
		return err
	}
	labels, _ := json.Marshal(p.Labels)
	_, err = tx.Exec(ctx, `UPDATE probes SET name=$3, target=$4, module=$5, interval_s=$6::int, timeout_s=$7, environment=$8, labels=$9, enabled=$10, updated_at=now(),
		next_run_at = CASE WHEN $11 OR (NOT enabled AND $10) THEN now() ELSE least(next_run_at, now() + make_interval(secs => $6::int)) END,
		last_run_at = CASE WHEN $11 THEN NULL ELSE last_run_at END,
		last_success = CASE WHEN $11 THEN NULL ELSE last_success END,
		last_duration_ms = CASE WHEN $11 THEN NULL ELSE last_duration_ms END,
		last_status = CASE WHEN $11 THEN NULL ELSE last_status END,
		last_error = CASE WHEN $11 THEN '' ELSE last_error END,
		last_cert_expiry = CASE WHEN $11 THEN NULL ELSE last_cert_expiry END,
		failures = CASE WHEN $11 THEN 0 ELSE failures END,
		state_since = CASE WHEN $11 THEN NULL ELSE state_since END
		WHERE tenant_id=$1 AND id=$2`,
		p.TenantID, p.ID, p.Name, p.Target, p.Module, p.IntervalS, p.TimeoutS, p.Environment, labels, p.Enabled, reset)
	if uniqueViolation(err) {
		return ErrNameTaken
	}
	if err != nil {
		return err
	}
	if reset {
		_, err = tx.Exec(ctx, `DELETE FROM probe_results WHERE probe_id=$1`, p.ID)
	}
	return err
}

// SetEnabled pauses or resumes a probe; resuming runs it at once.
func (s *Store) SetEnabled(ctx context.Context, tenantID, id string, on bool) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	tag, err := s.DB.Exec(ctx, `UPDATE probes SET enabled=$3, updated_at=now(), next_run_at = CASE WHEN $3 THEN now() ELSE next_run_at END WHERE tenant_id=$1 AND id=$2`, tenantID, id, on)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// Delete deletes a probe and its results.
func (s *Store) Delete(ctx context.Context, tenantID, id string) error {
	return s.DeleteWith(ctx, tenantID, id, nil)
}

// DeleteIn deletes a probe with the pool or the caller's transaction.
func DeleteIn(ctx context.Context, q Querier, tenantID, id string) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	tag, err := q.Exec(ctx, `DELETE FROM probes WHERE tenant_id=$1 AND id=$2`, tenantID, id)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// DeleteWith deletes a probe and runs also in the same transaction (the
// API removes the alert rules that watch it); an error from also undoes
// the deletion.
func (s *Store) DeleteWith(ctx context.Context, tenantID, id string, also func(pgx.Tx) error) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if err := DeleteIn(ctx, tx, tenantID, id); err != nil {
			return err
		}
		if also != nil {
			return also(tx)
		}
		return nil
	})
}

// --- scheduling and results

// Claim takes up to n due probes of running accounts (provisioning too:
// probes need only PostgreSQL, not the tenant stack) and moves their next
// run one interval ahead (from the schedule, not from now, so the cadence
// holds; a probe far behind restarts from now). SKIP LOCKED lets several
// probers share the table.
func (s *Store) Claim(ctx context.Context, n int) ([]Probe, error) {
	rows, err := s.DB.Query(ctx, `UPDATE probes p SET next_run_at = greatest(p.next_run_at + make_interval(secs => p.interval_s), now() + make_interval(secs => p.interval_s) / 2)
		FROM (SELECT pr.id FROM probes pr JOIN tenants t ON t.id = pr.tenant_id
		      WHERE pr.enabled AND pr.next_run_at <= now() AND t.status IN ('provisioning','active','grace')
		      ORDER BY pr.next_run_at LIMIT $1 FOR UPDATE OF pr SKIP LOCKED) due
		WHERE p.id = due.id
		RETURNING p.tenant_id, `+prefixed("p.", probeCols), n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Probe
	for rows.Next() {
		var tenant string
		var p Probe
		var labels []byte
		if err := rows.Scan(&tenant, &p.ID, &p.Name, &p.Target, &p.Module, &p.IntervalS, &p.TimeoutS, &p.Environment, &labels, &p.Enabled, &p.CreatedAt, &p.UpdatedAt,
			&p.LastRunAt, &p.LastSuccess, &p.LastDurationMs, &p.LastStatus, &p.LastError, &p.LastCertExpiry, &p.Failures, &p.StateSince, &p.NextRunAt); err != nil {
			return nil, err
		}
		p.TenantID = tenant
		_ = json.Unmarshal(labels, &p.Labels)
		out = append(out, p)
	}
	return out, rows.Err()
}

// prefixed qualifies a column list ("a, b" -> "p.a, p.b").
func prefixed(prefix, cols string) string {
	parts := strings.Split(cols, ",")
	for i, c := range parts {
		c = strings.TrimSpace(c)
		parts[i] = prefix + c
	}
	return strings.Join(parts, ", ")
}

// Save records a result and updates the probe's summary in one statement
// pair. A probe deleted mid-check is ignored.
func (s *Store) Save(ctx context.Context, tenantID, probeID string, r Result) error {
	info, _ := json.Marshal(r.Info)
	var status *int
	if r.StatusCode != 0 {
		status = &r.StatusCode
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE probes SET last_run_at=$3, last_success=$4, last_duration_ms=$5, last_status=$6, last_error=$7,
			last_cert_expiry = coalesce($8, CASE WHEN $4 THEN NULL ELSE last_cert_expiry END),
			failures = CASE WHEN $4 THEN 0 ELSE failures + 1 END,
			state_since = CASE WHEN last_success IS DISTINCT FROM $4 THEN $3 ELSE coalesce(state_since, $3) END
			WHERE tenant_id=$1 AND id=$2 AND (last_run_at IS NULL OR last_run_at <= $3)`,
			tenantID, probeID, r.At, r.Success, r.DurationMs, status, r.Error, r.CertExpiry)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			var exists bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM probes WHERE tenant_id=$1 AND id=$2)`, tenantID, probeID).Scan(&exists); err != nil || !exists {
				return err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO probe_results (probe_id, tenant_id, at, success, duration_ms, status_code, error, cert_expiry, ip, location, info)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
			probeID, tenantID, r.At, r.Success, r.DurationMs, status, r.Error, r.CertExpiry, r.IP, r.Location, info)
		return err
	})
}

// Prune deletes results older than keep, in batches.
func (s *Store) Prune(ctx context.Context, keep time.Duration) (int64, error) {
	var total int64
	for {
		tag, err := s.DB.Exec(ctx, `DELETE FROM probe_results WHERE ctid IN (SELECT ctid FROM probe_results WHERE at < now() - make_interval(secs => $1) LIMIT 5000)`, keep.Seconds())
		if err != nil {
			return total, err
		}
		total += tag.RowsAffected()
		if tag.RowsAffected() < 5000 {
			return total, nil
		}
	}
}
