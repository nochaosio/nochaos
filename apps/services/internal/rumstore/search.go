package rumstore

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/errgroup"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
)

// summaryColumns is the projection behind rum.Summary, one constant so the
// list query and the facet queries can never drift apart.
const summaryColumns = `
	id, environment, status, started_at, ended_at, duration_ms, event_count, size_bytes,
	user_id, user_email, user_name, anonymous, browser, os, device_type, country,
	entry_url, exit_url, error_count, rage_click_count, dead_click_count, click_count, page_count,
	attributes, replay, has_gaps, lcp_ms, cls, inp_ms, fcp_ms, ttfb_ms`

func scanSummaries(rows pgx.Rows) ([]rum.Summary, error) {
	out := make([]rum.Summary, 0, 32)
	for rows.Next() {
		var (
			s          rum.Summary
			deviceType string
			vitals     rum.WebVitals
		)
		if err := rows.Scan(&s.SessionID, &s.Environment, &s.Status, &s.StartedAt, &s.EndedAt, &s.DurationMs, &s.EventCount, &s.SizeBytes,
			&s.UserID, &s.UserEmail, &s.UserName, &s.Anonymous, &s.Browser, &s.OS, &deviceType, &s.Country,
			&s.EntryURL, &s.ExitURL, &s.ErrorCount, &s.RageClickCount, &s.DeadClickCount, &s.ClickCount, &s.PageCount,
			&s.Attributes, &s.Replay, &s.HasGaps, &vitals.LCPMs, &vitals.CLS, &vitals.INPMs, &vitals.FCPMs, &vitals.TTFBMs); err != nil {
			return nil, err
		}
		s.DeviceType = rum.DeviceType(deviceType)
		if !vitals.Empty() {
			s.Vitals = &vitals
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// Sort is a supported ordering of the session list.
type Sort string

const (
	SortStartedAt Sort = "started_at"
	SortDuration  Sort = "duration"
	SortErrors    Sort = "errors"
	SortEvents    Sort = "events"
)

// column maps a sort to its SQL column. Values are validated rather than
// interpolated blindly: this is the one place user input reaches ORDER BY.
func (f Sort) column() string {
	switch f {
	case SortDuration:
		return "duration_ms"
	case SortErrors:
		return "error_count"
	case SortEvents:
		return "event_count"
	default:
		return "started_at"
	}
}

func (f Sort) Valid() bool {
	switch f {
	case SortStartedAt, SortDuration, SortErrors, SortEvents:
		return true
	}
	return false
}

// Query is a parsed session search.
type Query struct {
	TenantID    string
	Environment string
	// Environments is a list of environments; when set it is used instead
	// of Environment.
	Environments []string
	From, To     time.Time

	Text       string
	UserID     string
	UserEmail  string
	Browsers   []string
	OSes       []string
	Devices    []string
	Countries  []string
	Statuses   []string
	URLPrefix  string
	Attributes map[string]string

	MinDurationMs *int64
	MaxDurationMs *int64
	HasErrors     *bool
	HasRageClicks *bool

	Sort   Sort
	Order  string // asc | desc
	Cursor string
	Limit  int
}

// Result is a page of sessions plus facet counts.
type Result struct {
	Sessions        []rum.Summary      `json:"sessions"`
	NextCursor      string             `json:"next_cursor,omitempty"`
	Total           int                `json:"total"`
	TotalIsEstimate bool               `json:"total_is_estimate,omitempty"`
	Facets          map[string][]Facet `json:"facets"`
}

type Facet struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}

// exactCountLimit is where counting every matching row costs more than the
// number is worth; past it the UI shows "10 000+".
const exactCountLimit = 10000

// cursor is the keyset position: the sort value and the id, because sort
// values are not unique and offset-free pagination needs a total order.
type cursor struct {
	Sort string `json:"s"`
	ID   string `json:"id"`
}

func encodeCursor(c cursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (cursor, error) {
	var c cursor
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return c, errors.New("invalid cursor")
	}
	if err := json.Unmarshal(b, &c); err != nil || c.ID == "" {
		return c, errors.New("invalid cursor")
	}
	return c, nil
}

// conditions builds the shared WHERE clause. Every user value goes in as a
// bound parameter; only validated identifiers reach the SQL string.
type conditions struct {
	sql  []string
	args []any
}

var placeholder = regexp.MustCompile(`\$(\d+)`)

// add rewrites the clause's $N placeholders to the running parameter index
// in one pass (a sequential replace would turn "$2" into "$12" and then
// rewrite the "$1" inside it), so each condition is written in isolation.
func (c *conditions) add(clause string, args ...any) {
	n := len(c.args)
	rewritten := placeholder.ReplaceAllStringFunc(clause, func(m string) string {
		i, _ := strconv.Atoi(m[1:])
		return fmt.Sprintf("$%d", n+i)
	})
	c.sql = append(c.sql, rewritten)
	c.args = append(c.args, args...)
}

func (c *conditions) where() string {
	if len(c.sql) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(c.sql, " AND ")
}

// build assembles the filter, optionally skipping one dimension so a facet
// can count the values a user could still switch to.
func (q *Query) build(skipDimension string) *conditions {
	c := &conditions{}
	c.add(`tenant_id = $1`, q.TenantID)
	c.add(`started_at >= $1`, q.From)
	c.add(`started_at <= $1`, q.To)
	if env := envFilter(q.Environment, q.Environments); env != nil {
		c.add(`environment `+fmt.Sprintf(env.op, 1), env.arg)
	}
	if q.Text != "" {
		// Served by the trigram index; lowering matches how search_text is kept.
		c.add(`search_text LIKE '%' || $1 || '%'`, strings.ToLower(q.Text))
	}
	if q.UserID != "" {
		c.add(`user_id = $1`, q.UserID)
	}
	if q.UserEmail != "" {
		c.add(`user_email = $1`, rum.NormalizeEmail(q.UserEmail))
	}
	if len(q.Browsers) > 0 && skipDimension != "browser" {
		c.add(`browser = ANY($1)`, q.Browsers)
	}
	if len(q.OSes) > 0 && skipDimension != "os" {
		c.add(`os = ANY($1)`, q.OSes)
	}
	if len(q.Devices) > 0 && skipDimension != "device_type" {
		c.add(`device_type = ANY($1)`, q.Devices)
	}
	if len(q.Countries) > 0 && skipDimension != "country" {
		c.add(`country = ANY($1)`, q.Countries)
	}
	if len(q.Statuses) > 0 {
		c.add(`status = ANY($1)`, q.Statuses)
	}
	if q.URLPrefix != "" {
		c.add(`(entry_url LIKE $1 || '%' OR EXISTS (SELECT 1 FROM unnest(urls) u WHERE u LIKE $1 || '%'))`, q.URLPrefix)
	}
	if len(q.Attributes) > 0 {
		if attrs, err := json.Marshal(q.Attributes); err == nil {
			c.add(`attributes @> $1::jsonb`, attrs) // the GIN jsonb_path_ops index
		}
	}
	if q.MinDurationMs != nil {
		c.add(`duration_ms >= $1`, *q.MinDurationMs)
	}
	if q.MaxDurationMs != nil {
		c.add(`duration_ms <= $1`, *q.MaxDurationMs)
	}
	if q.HasErrors != nil {
		if *q.HasErrors {
			c.add(`error_count > 0`)
		} else {
			c.add(`error_count = 0`)
		}
	}
	if q.HasRageClicks != nil {
		if *q.HasRageClicks {
			c.add(`rage_click_count > 0`)
		} else {
			c.add(`rage_click_count = 0`)
		}
	}
	return c
}

func (q *Query) normalize() {
	if q.Limit <= 0 || q.Limit > 100 {
		q.Limit = 25
	}
	if !q.Sort.Valid() {
		q.Sort = SortStartedAt
	}
	if q.Order != "asc" {
		q.Order = "desc"
	}
	if q.To.IsZero() {
		q.To = time.Now().UTC()
	}
	if q.From.IsZero() {
		q.From = q.To.Add(-24 * time.Hour)
	}
}

// Search runs a session query: one page, the total and the facet counts.
func (s *Store) Search(ctx context.Context, q Query) (*Result, error) {
	q.normalize()
	c := q.build("")
	// Keyset pagination: continue strictly after the cursor position in the
	// sort's direction. Page 500 costs the same as page 1: there is no OFFSET.
	if q.Cursor != "" {
		cur, err := decodeCursor(q.Cursor)
		if err != nil {
			return nil, err
		}
		cmp := "<"
		if q.Order == "asc" {
			cmp = ">"
		}
		if q.Sort == SortStartedAt {
			t, err := time.Parse(time.RFC3339Nano, cur.Sort)
			if err != nil {
				return nil, errors.New("invalid cursor")
			}
			c.add(fmt.Sprintf(`(started_at, id) %s ($1, $2)`, cmp), t, cur.ID)
		} else {
			c.add(fmt.Sprintf(`(%s, id) %s ($1::bigint, $2)`, q.Sort.column(), cmp), cur.Sort, cur.ID)
		}
	}
	direction := "DESC"
	if q.Order == "asc" {
		direction = "ASC"
	}
	args := append([]any{}, c.args...)
	args = append(args, q.Limit+1) // one extra row tells whether another page exists
	listSQL := fmt.Sprintf(`SELECT %s FROM rum_sessions%s ORDER BY %s %s, id %s LIMIT $%d`,
		summaryColumns, c.where(), q.Sort.column(), direction, direction, len(args))
	rows, err := s.DB.Query(ctx, listSQL, args...)
	if err != nil {
		return nil, err
	}
	sessions, err := scanSummaries(rows)
	rows.Close()
	if err != nil {
		return nil, err
	}
	res := &Result{Facets: map[string][]Facet{}}
	if len(sessions) > q.Limit {
		last := sessions[q.Limit-1]
		sessions = sessions[:q.Limit]
		res.NextCursor = encodeCursor(cursor{Sort: sortValue(q.Sort, last), ID: last.SessionID})
	}
	res.Sessions = sessions
	// The count and the four facets are independent: run them together on
	// the pool instead of one after the other (6 round trips become 2).
	dims := []string{"browser", "os", "device_type", "country"}
	g, gctx := errgroup.WithContext(ctx)
	var mu sync.Mutex
	g.Go(func() error {
		total, est, err := s.countMatches(gctx, q)
		if err != nil {
			return err
		}
		mu.Lock()
		res.Total, res.TotalIsEstimate = total, est
		mu.Unlock()
		return nil
	})
	for _, dim := range dims {
		g.Go(func() error {
			facets, err := s.facet(gctx, q, dim)
			if err != nil {
				return err
			}
			mu.Lock()
			res.Facets[dim] = facets
			mu.Unlock()
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return nil, err
	}
	return res, nil
}

func sortValue(f Sort, s rum.Summary) string {
	switch f {
	case SortDuration:
		return fmt.Sprint(s.DurationMs)
	case SortErrors:
		return fmt.Sprint(s.ErrorCount)
	case SortEvents:
		return fmt.Sprint(s.EventCount)
	default:
		return s.StartedAt.UTC().Format(time.RFC3339Nano)
	}
}

func (s *Store) countMatches(ctx context.Context, q Query) (int, bool, error) {
	c := q.build("")
	args := append([]any{}, c.args...)
	args = append(args, exactCountLimit+1)
	var n int
	if err := s.DB.QueryRow(ctx, fmt.Sprintf(`SELECT count(*) FROM (SELECT 1 FROM rum_sessions%s LIMIT $%d) t`, c.where(), len(args)), args...).Scan(&n); err != nil {
		return 0, false, err
	}
	if n > exactCountLimit {
		return exactCountLimit, true, nil
	}
	return n, false, nil
}

// facet counts the distinct values of one dimension, excluding that
// dimension's own filter: a user who selected Chrome still sees how many
// Firefox sessions adding it would give. The column is one of four constants.
func (s *Store) facet(ctx context.Context, q Query, column string) ([]Facet, error) {
	c := q.build(column)
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`SELECT %s AS value, count(*) AS n FROM rum_sessions%s GROUP BY 1 HAVING %s <> '' ORDER BY n DESC, value ASC LIMIT 20`,
		column, c.where(), column), c.args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Facet{}
	for rows.Next() {
		var f Facet
		if err := rows.Scan(&f.Value, &f.Count); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}
