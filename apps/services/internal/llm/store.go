package llm

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Settings are the account's AI observability preferences.
type Settings struct {
	Attribution   string  `json:"attribution"`
	MonthlyBudget float64 `json:"monthly_budget_usd"`
	LoopToolCalls int     `json:"loop_tool_calls"`
	RunawayCalls  int     `json:"runaway_calls"`
}

// DefaultSettings apply until the account saves its own.
var DefaultSettings = Settings{LoopToolCalls: 5, RunawayCalls: 25}

// ValidationError is a user-facing input error (HTTP 400).
type ValidationError struct{ Msg string }

func (e ValidationError) Error() string { return e.Msg }

func invalid(format string, a ...any) error { return ValidationError{Msg: fmt.Sprintf(format, a...)} }

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// Validate checks settings submitted by a user.
func (s *Settings) Validate() error {
	s.Attribution = strings.TrimSpace(s.Attribution)
	if !ValidAttribution(s.Attribution) {
		return invalid("attribution must be a span or resource attribute, such as span_attr:app.team or resource_attr:team")
	}
	if !finite(s.MonthlyBudget) || s.MonthlyBudget < 0 || s.MonthlyBudget > 1e9 {
		return invalid("monthly budget must be between 0 and 1000000000 US dollars")
	}
	if s.LoopToolCalls < 2 || s.LoopToolCalls > 1000 {
		return invalid("loop threshold must be between 2 and 1000 tool calls")
	}
	if s.RunawayCalls < 2 || s.RunawayCalls > 10000 {
		return invalid("runaway threshold must be between 2 and 10000 model calls")
	}
	return nil
}

// ValidatePrice checks a price submitted by a user.
func ValidatePrice(p *Price) error {
	p.Model = strings.ToLower(strings.TrimSpace(p.Model))
	p.Provider = strings.TrimSpace(p.Provider)
	if p.Model == "" || len(p.Model) > 200 || strings.ContainsAny(p.Model, " \t\n\"\\") {
		return invalid("model must be a model id or a prefix of one, up to 200 characters without spaces or quotes")
	}
	if len(p.Provider) > 64 {
		return invalid("provider must have at most 64 characters")
	}
	for name, v := range map[string]*float64{"input": &p.Input, "output": &p.Output, "cache read": p.CacheRead, "cache write": p.CacheWrite} {
		if v != nil && (!finite(*v) || *v < 0 || *v > 100000) {
			return invalid("%s price must be between 0 and 100000 US dollars per million tokens", name)
		}
	}
	p.Cheaper, p.Custom = "", true
	return nil
}

// MaxPrices bounds an account's own catalog.
const MaxPrices = 200

// Store persists settings and prices, scoped by tenant.
type Store struct{ DB *pgxpool.Pool }

// Settings returns the account's settings, or the defaults.
func (s *Store) Settings(ctx context.Context, tenant string) (Settings, error) {
	st := DefaultSettings
	err := s.DB.QueryRow(ctx, `SELECT attribution, monthly_budget, loop_tool_calls, runaway_calls FROM llm_settings WHERE tenant_id=$1`, tenant).
		Scan(&st.Attribution, &st.MonthlyBudget, &st.LoopToolCalls, &st.RunawayCalls)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultSettings, nil
	}
	return st, err
}

// SaveSettings validates and stores the settings.
func (s *Store) SaveSettings(ctx context.Context, tenant string, st Settings) (Settings, error) {
	if err := st.Validate(); err != nil {
		return st, err
	}
	_, err := s.DB.Exec(ctx, `INSERT INTO llm_settings (tenant_id, attribution, monthly_budget, loop_tool_calls, runaway_calls)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (tenant_id) DO UPDATE SET attribution=$2, monthly_budget=$3, loop_tool_calls=$4, runaway_calls=$5, updated_at=now()`,
		tenant, st.Attribution, st.MonthlyBudget, st.LoopToolCalls, st.RunawayCalls)
	return st, err
}

// Prices returns the account's own prices.
func (s *Store) Prices(ctx context.Context, tenant string) ([]Price, error) {
	rows, err := s.DB.Query(ctx, `SELECT model, provider, input, output, cache_read, cache_write FROM llm_prices WHERE tenant_id=$1 ORDER BY model`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Price{}
	for rows.Next() {
		p := Price{Custom: true}
		if err := rows.Scan(&p.Model, &p.Provider, &p.Input, &p.Output, &p.CacheRead, &p.CacheWrite); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Catalog is the account's prices on top of the built-in list.
func (s *Store) Catalog(ctx context.Context, tenant string) (Catalog, error) {
	ps, err := s.Prices(ctx, tenant)
	if err != nil {
		return NewCatalog(nil), err
	}
	return NewCatalog(ps), nil
}

// ErrPriceLimit is the account's catalog being full.
var ErrPriceLimit = ValidationError{Msg: fmt.Sprintf("an account can set at most %d prices", MaxPrices)}

// SavePrice validates and upserts one price.
func (s *Store) SavePrice(ctx context.Context, tenant string, p Price) (Price, error) {
	if err := ValidatePrice(&p); err != nil {
		return p, err
	}
	var n int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM llm_prices WHERE tenant_id=$1 AND model<>$2`, tenant, p.Model).Scan(&n); err != nil {
		return p, err
	}
	if n >= MaxPrices {
		return p, ErrPriceLimit
	}
	_, err := s.DB.Exec(ctx, `INSERT INTO llm_prices (tenant_id, model, provider, input, output, cache_read, cache_write)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (tenant_id, model) DO UPDATE SET provider=$3, input=$4, output=$5, cache_read=$6, cache_write=$7, updated_at=now()`,
		tenant, p.Model, p.Provider, p.Input, p.Output, p.CacheRead, p.CacheWrite)
	return p, err
}

// DeletePrice removes one of the account's prices; ok is false when it did not exist.
func (s *Store) DeletePrice(ctx context.Context, tenant, model string) (bool, error) {
	tag, err := s.DB.Exec(ctx, `DELETE FROM llm_prices WHERE tenant_id=$1 AND model=$2`, tenant, strings.ToLower(model))
	return tag.RowsAffected() > 0, err
}
