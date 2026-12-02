package rumstore

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
)

// Window scopes every statistic: a tenant, optional environments and a
// time range. Attributes narrows to sessions carrying every pair (how one
// account's RUM is split per release, per tenant of theirs, per channel).
type Window struct {
	TenantID    string
	Environment string
	// Environments is a list of environments (the API's ?env=a,b); when
	// set it is used instead of Environment.
	Environments []string
	From, To     time.Time
	Attributes   map[string]string
	// IncludeBots counts sessions classified as bots (headless browsers,
	// crawlers, the customer's own synthetic tests); left out by default so
	// they do not distort the vitals and the funnel (docs/rum.md).
	IncludeBots bool
}

// scope renders the predicate shared by every statistic, with $1..$n bound
// to the window; alias is how rum_sessions is spelled in the query.
func (w Window) scope(alias string) (string, []any) {
	p := ""
	if alias != "" {
		p = alias + "."
	}
	sql := fmt.Sprintf(`%stenant_id = $1 AND %sstarted_at >= $2 AND %sstarted_at <= $3`, p, p, p)
	args := []any{w.TenantID, w.From, w.To}
	if env := envFilter(w.Environment, w.Environments); env != nil {
		args = append(args, env.arg)
		sql += fmt.Sprintf(` AND %senvironment `+env.op, p, len(args))
	}
	if len(w.Attributes) > 0 {
		raw, _ := json.Marshal(w.Attributes)
		args = append(args, raw)
		sql += fmt.Sprintf(` AND %sattributes @> $%d::jsonb`, p, len(args))
	}
	if !w.IncludeBots {
		sql += fmt.Sprintf(` AND %sdevice_type <> 'bot'`, p)
	}
	return sql, args
}

// pageScope is the same window over rum_page_views, reaching the session
// for the attribute filter (page views carry no labels of their own).
func (w Window) pageScope() (string, []any) {
	sql := `pv.tenant_id = $1 AND pv.started_at >= $2 AND pv.started_at <= $3`
	args := []any{w.TenantID, w.From, w.To}
	if env := envFilter(w.Environment, w.Environments); env != nil {
		args = append(args, env.arg)
		sql += fmt.Sprintf(` AND pv.environment `+env.op, len(args))
	}
	if len(w.Attributes) > 0 {
		raw, _ := json.Marshal(w.Attributes)
		args = append(args, raw)
		sql += fmt.Sprintf(` AND EXISTS (SELECT 1 FROM rum_sessions s WHERE s.tenant_id = pv.tenant_id AND s.id = pv.session_id AND s.attributes @> $%d::jsonb)`, len(args))
	}
	if !w.IncludeBots {
		sql += ` AND NOT EXISTS (SELECT 1 FROM rum_sessions b WHERE b.tenant_id = pv.tenant_id AND b.id = pv.session_id AND b.device_type = 'bot')`
	}
	return sql, args
}

// envPredicate is an environment filter: op is "= $%d" for one name (the
// argument a string) or "= ANY($%d)" for several (a text[] argument).
type envPredicate struct {
	op  string
	arg any
}

// envFilter picks the list when set, else the single environment; nil
// filters nothing.
func envFilter(one string, list []string) *envPredicate {
	if len(list) == 0 && one != "" {
		list = []string{one}
	}
	switch len(list) {
	case 0:
		return nil
	case 1:
		return &envPredicate{op: "= $%d", arg: list[0]}
	}
	return &envPredicate{op: "= ANY($%d)", arg: list}
}

// Step picks a bucket width that keeps a chart under about 200 points.
func Step(from, to time.Time) time.Duration {
	span := to.Sub(from)
	switch {
	case span <= time.Hour:
		return time.Minute
	case span <= 6*time.Hour:
		return 5 * time.Minute
	case span <= 24*time.Hour:
		return 15 * time.Minute
	case span <= 7*24*time.Hour:
		return time.Hour
	case span <= 30*24*time.Hour:
		return 6 * time.Hour
	default:
		return 24 * time.Hour
	}
}

// bucket snaps a timestamp column onto absolute multiples of the step, the
// same grid generate_series below starts on, so the LEFT JOIN meets.
func bucket(col, step string) string {
	return fmt.Sprintf(`to_timestamp(floor(extract(epoch FROM %s) / extract(epoch FROM %s::interval)) * extract(epoch FROM %s::interval))`, col, step, step)
}

// Overview is the headline of the Frontend workspace.
type Overview struct {
	From, To      time.Time     `json:"-"`
	StepSeconds   int           `json:"step_seconds"`
	Sessions      int           `json:"sessions"`
	UniqueUsers   int           `json:"unique_users"`
	PageViews     int           `json:"page_views"`
	AvgDurationMs int64         `json:"avg_duration_ms"`
	P95DurationMs int64         `json:"p95_duration_ms"`
	ErrorSessions int           `json:"error_sessions"`
	ErrorRate     float64       `json:"error_rate"`
	RageSessions  int           `json:"rage_sessions"`
	DeadSessions  int           `json:"dead_click_sessions"`
	ActiveNow     int           `json:"active_now"`
	StorageBytes  int64         `json:"storage_bytes"`
	Series        []SeriesPoint `json:"series"`
	// Previous holds the same totals over the window right before this one,
	// so a tile can say "up 12%" instead of a bare number.
	Previous *Totals `json:"previous,omitempty"`
}

type Totals struct {
	Sessions      int     `json:"sessions"`
	UniqueUsers   int     `json:"unique_users"`
	PageViews     int     `json:"page_views"`
	AvgDurationMs int64   `json:"avg_duration_ms"`
	ErrorSessions int     `json:"error_sessions"`
	ErrorRate     float64 `json:"error_rate"`
	RageSessions  int     `json:"rage_sessions"`
}

type SeriesPoint struct {
	T          time.Time `json:"t"`
	Sessions   int       `json:"sessions"`
	Errors     int       `json:"errors"`
	RageClicks int       `json:"rage_clicks"`
}

func (s *Store) totals(ctx context.Context, w Window) (Totals, int64, int, error) {
	scope, args := w.scope("")
	var t Totals
	var storage int64
	var active int
	err := s.DB.QueryRow(ctx, `
		SELECT count(*), count(DISTINCT NULLIF(COALESCE(NULLIF(user_id, ''), user_email), '')),
		       COALESCE(sum(page_count), 0), COALESCE(avg(duration_ms), 0)::bigint,
		       count(*) FILTER (WHERE error_count > 0), count(*) FILTER (WHERE rage_click_count > 0),
		       COALESCE(sum(size_bytes), 0), count(*) FILTER (WHERE status = 'active')
		FROM rum_sessions WHERE `+scope, args...).
		Scan(&t.Sessions, &t.UniqueUsers, &t.PageViews, &t.AvgDurationMs, &t.ErrorSessions, &t.RageSessions, &storage, &active)
	if err != nil {
		return t, 0, 0, err
	}
	if t.Sessions > 0 {
		t.ErrorRate = float64(t.ErrorSessions) / float64(t.Sessions)
	}
	return t, storage, active, nil
}

// Overview computes the headline and its time series: two aggregate
// queries plus one bucketed series, with empty buckets filled as zeroes.
func (s *Store) Overview(ctx context.Context, w Window) (*Overview, error) {
	step := Step(w.From, w.To)
	cur, storage, active, err := s.totals(ctx, w)
	if err != nil {
		return nil, err
	}
	ov := &Overview{From: w.From, To: w.To, StepSeconds: int(step.Seconds()),
		Sessions: cur.Sessions, UniqueUsers: cur.UniqueUsers, PageViews: cur.PageViews, AvgDurationMs: cur.AvgDurationMs,
		ErrorSessions: cur.ErrorSessions, ErrorRate: cur.ErrorRate, RageSessions: cur.RageSessions, ActiveNow: active, StorageBytes: storage}
	span := w.To.Sub(w.From)
	prevW := w
	prevW.From, prevW.To = w.From.Add(-span), w.From
	prev, _, _, err := s.totals(ctx, prevW)
	if err != nil {
		return nil, err
	}
	ov.Previous = &prev
	scope, args := w.scope("")
	args = append(args, step)
	stepArg := fmt.Sprintf("$%d", len(args))
	if err := s.DB.QueryRow(ctx, `SELECT COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::bigint,
		count(*) FILTER (WHERE dead_click_count > 0) FROM rum_sessions WHERE `+scope, args[:len(args)-1]...).Scan(&ov.P95DurationMs, &ov.DeadSessions); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`
		SELECT b.bucket, COALESCE(x.sessions, 0), COALESCE(x.errors, 0), COALESCE(x.rage, 0)
		FROM generate_series(%s, $3::timestamptz, %s::interval) AS b(bucket)
		LEFT JOIN (
			SELECT %s AS bucket, count(*) AS sessions,
			       count(*) FILTER (WHERE error_count > 0) AS errors, count(*) FILTER (WHERE rage_click_count > 0) AS rage
			FROM rum_sessions WHERE %s GROUP BY 1
		) x ON x.bucket = b.bucket ORDER BY b.bucket`,
		bucket("$2::timestamptz", stepArg), stepArg, bucket("started_at", stepArg), scope), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ov.Series = []SeriesPoint{}
	for rows.Next() {
		var p SeriesPoint
		if err := rows.Scan(&p.T, &p.Sessions, &p.Errors, &p.RageClicks); err != nil {
			return nil, err
		}
		ov.Series = append(ov.Series, p)
	}
	return ov, rows.Err()
}

// VitalSummary is one Core Web Vital aggregated over the window. The
// headline is p75, the percentile Google's thresholds are defined against;
// an average hides exactly the tail that makes a site feel slow.
type VitalSummary struct {
	Name             string  `json:"name"`
	P50              float64 `json:"p50"`
	P75              float64 `json:"p75"`
	P95              float64 `json:"p95"`
	Rating           string  `json:"rating"`
	Good             int     `json:"good"`
	NeedsImprovement int     `json:"needs_improvement"`
	Poor             int     `json:"poor"`
	Samples          int     `json:"samples"`
}

type Vitals struct {
	StepSeconds int            `json:"step_seconds"`
	Metrics     []VitalSummary `json:"metrics"`
	PageViews   int            `json:"page_views"`
	Sessions    int            `json:"sessions"`
	Series      []VitalPoint   `json:"series"`
}

// VitalPoint is one bucket of the trend, p75 per metric.
type VitalPoint struct {
	T    time.Time `json:"t"`
	LCP  *float64  `json:"lcp,omitempty"`
	CLS  *float64  `json:"cls,omitempty"`
	INP  *float64  `json:"inp,omitempty"`
	FCP  *float64  `json:"fcp,omitempty"`
	TTFB *float64  `json:"ttfb,omitempty"`
}

// vitalColumns maps a metric to its page_views column: the mapping is a
// table so the generated SQL never carries caller text.
var vitalColumns = map[string]string{"LCP": "lcp_ms", "CLS": "cls", "INP": "inp_ms", "FCP": "fcp_ms", "TTFB": "ttfb_ms"}

// Vitals computes the Core Web Vitals rollup for the window.
func (s *Store) Vitals(ctx context.Context, w Window) (*Vitals, error) {
	step := Step(w.From, w.To)
	out := &Vitals{StepSeconds: int(step.Seconds()), Metrics: []VitalSummary{}, Series: []VitalPoint{}}
	scope, args := w.pageScope()
	if err := s.DB.QueryRow(ctx, `SELECT count(*), count(DISTINCT pv.session_id) FROM rum_page_views pv WHERE `+scope, args...).Scan(&out.PageViews, &out.Sessions); err != nil {
		return nil, err
	}
	// One percentile query per metric, run together.
	sums := make([]*VitalSummary, len(rum.VitalNames))
	g, gctx := errgroup.WithContext(ctx)
	for i, name := range rum.VitalNames {
		g.Go(func() error {
			sum, err := s.vitalSummary(gctx, w, name)
			sums[i] = sum
			return err
		})
	}
	if err := g.Wait(); err != nil {
		return nil, err
	}
	for _, sum := range sums {
		// A metric no browser reported is omitted rather than charted as
		// zeroes: Safari has no INP, for instance.
		if sum.Samples > 0 {
			out.Metrics = append(out.Metrics, *sum)
		}
	}
	args = append(args, step)
	stepArg := fmt.Sprintf("$%d", len(args))
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`
		SELECT b.bucket, x.lcp, x.cls, x.inp, x.fcp, x.ttfb
		FROM generate_series(%s, $3::timestamptz, %s::interval) AS b(bucket)
		LEFT JOIN (
			SELECT %s AS bucket,
			       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.lcp_ms) AS lcp, percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.cls) AS cls,
			       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.inp_ms) AS inp, percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.fcp_ms) AS fcp,
			       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.ttfb_ms) AS ttfb
			FROM rum_page_views pv WHERE %s GROUP BY 1
		) x ON x.bucket = b.bucket ORDER BY b.bucket`,
		bucket("$2::timestamptz", stepArg), stepArg, bucket("pv.started_at", stepArg), scope), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p VitalPoint
		if err := rows.Scan(&p.T, &p.LCP, &p.CLS, &p.INP, &p.FCP, &p.TTFB); err != nil {
			return nil, err
		}
		out.Series = append(out.Series, p)
	}
	return out, rows.Err()
}

func (s *Store) vitalSummary(ctx context.Context, w Window, name string) (*VitalSummary, error) {
	col := vitalColumns[name]
	good, poor, _ := rum.Thresholds(name)
	scope, args := w.pageScope()
	args = append(args, good, poor)
	g, p := fmt.Sprintf("$%d", len(args)-1), fmt.Sprintf("$%d", len(args))
	sum := &VitalSummary{Name: name}
	err := s.DB.QueryRow(ctx, fmt.Sprintf(`
		SELECT COALESCE(percentile_cont(0.50) WITHIN GROUP (ORDER BY pv.%[1]s), 0), COALESCE(percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.%[1]s), 0),
		       COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY pv.%[1]s), 0),
		       count(*) FILTER (WHERE pv.%[1]s <= %[2]s), count(*) FILTER (WHERE pv.%[1]s > %[2]s AND pv.%[1]s <= %[3]s), count(*) FILTER (WHERE pv.%[1]s > %[3]s), count(*)
		FROM rum_page_views pv WHERE pv.%[1]s IS NOT NULL AND `+scope, col, g, p), args...).
		Scan(&sum.P50, &sum.P75, &sum.P95, &sum.Good, &sum.NeedsImprovement, &sum.Poor, &sum.Samples)
	if err != nil {
		return nil, err
	}
	sum.Rating = string(rum.RateVital(name, sum.P75))
	return sum, nil
}

// VitalP75 is one metric's p75 over the window, with the sample count; the
// alerter evaluates RUM rules with it. urlPrefix narrows to pages under it.
func (s *Store) VitalP75(ctx context.Context, w Window, name, urlPrefix string) (float64, int, error) {
	col, ok := vitalColumns[name]
	if !ok {
		return 0, 0, fmt.Errorf("unknown vital %q", name)
	}
	scope, args := w.pageScope()
	if urlPrefix != "" {
		args = append(args, urlPrefix)
		scope += fmt.Sprintf(` AND pv.url LIKE $%d || '%%'`, len(args))
	}
	var p75 float64
	var n int
	// The scope is appended after Sprintf: it may carry a literal '%'.
	err := s.DB.QueryRow(ctx, fmt.Sprintf(`SELECT COALESCE(percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.%[1]s), 0), count(*)
		FROM rum_page_views pv WHERE pv.%[1]s IS NOT NULL AND `, col)+scope, args...).Scan(&p75, &n)
	return p75, n, err
}

// SessionRates are the session-level ratios the alerter evaluates.
type SessionRates struct {
	Sessions  int
	ErrorRate float64 // sessions with an error / sessions
	RageRate  float64 // sessions with a rage click / sessions
}

func (s *Store) Rates(ctx context.Context, w Window) (SessionRates, error) {
	scope, args := w.scope("")
	var r SessionRates
	var errs, rage int
	err := s.DB.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE error_count > 0), count(*) FILTER (WHERE rage_click_count > 0)
		FROM rum_sessions WHERE `+scope, args...).Scan(&r.Sessions, &errs, &rage)
	if err != nil {
		return r, err
	}
	if r.Sessions > 0 {
		r.ErrorRate = float64(errs) / float64(r.Sessions)
		r.RageRate = float64(rage) / float64(r.Sessions)
	}
	return r, nil
}

// PageRow is one url's performance over the window.
type PageRow struct {
	URL       string   `json:"url"`
	Views     int      `json:"views"`
	Sessions  int      `json:"sessions"`
	LCPP75    *float64 `json:"lcp_p75,omitempty"`
	CLSP75    *float64 `json:"cls_p75,omitempty"`
	INPP75    *float64 `json:"inp_p75,omitempty"`
	FCPP75    *float64 `json:"fcp_p75,omitempty"`
	TTFBP75   *float64 `json:"ttfb_p75,omitempty"`
	LoadP75   *float64 `json:"load_p75,omitempty"`
	Rating    string   `json:"rating"`
	ErrorRate float64  `json:"error_rate"`
}

// Pages ranks urls by their p75 LCP, slowest first: the order somebody
// opening a RUM view actually wants. A page is rated by its worst Core Web
// Vital, as the Chrome UX report does: passing two of three still fails.
func (s *Store) Pages(ctx context.Context, w Window, limit int) ([]PageRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	scope, args := w.pageScope()
	args = append(args, limit)
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`
		SELECT pv.url, count(*), count(DISTINCT pv.session_id),
		       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.lcp_ms), percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.cls),
		       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.inp_ms), percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.fcp_ms),
		       percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.ttfb_ms), percentile_cont(0.75) WITHIN GROUP (ORDER BY pv.load_ms),
		       COALESCE(count(DISTINCT pv.session_id) FILTER (WHERE s.error_count > 0)::float / NULLIF(count(DISTINCT pv.session_id), 0), 0)
		FROM rum_page_views pv JOIN rum_sessions s ON s.tenant_id = pv.tenant_id AND s.id = pv.session_id
		WHERE %s GROUP BY pv.url ORDER BY 4 DESC NULLS LAST, 2 DESC LIMIT $%d`, scope, len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PageRow{}
	for rows.Next() {
		var p PageRow
		if err := rows.Scan(&p.URL, &p.Views, &p.Sessions, &p.LCPP75, &p.CLSP75, &p.INPP75, &p.FCPP75, &p.TTFBP75, &p.LoadP75, &p.ErrorRate); err != nil {
			return nil, err
		}
		p.Rating = string(rum.RatingGood)
		for name, value := range map[string]*float64{"LCP": p.LCPP75, "CLS": p.CLSP75, "INP": p.INPP75} {
			if value != nil && rum.WorseRating(rum.RateVital(name, *value), rum.Rating(p.Rating)) {
				p.Rating = string(rum.RateVital(name, *value))
			}
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// TopRow is one entry of a breakdown by browser, OS, device, country, url or user.
type TopRow struct {
	Value         string  `json:"value"`
	Sessions      int     `json:"sessions"`
	ErrorSessions int     `json:"error_sessions"`
	AvgDurationMs int64   `json:"avg_duration_ms"`
	Share         float64 `json:"share"`
}

// topColumns resolves a dimension to SQL; an unknown value is an error, so
// nothing reaches the query that is not one of these constants.
var topColumns = map[string]string{
	"browser": "browser", "os": "os", "device_type": "device_type", "country": "country", "url": "entry_url",
	"user": "COALESCE(NULLIF(user_email, ''), NULLIF(user_id, ''))",
}

func (s *Store) Top(ctx context.Context, w Window, dimension string, limit int) ([]TopRow, error) {
	col, ok := topColumns[dimension]
	if !ok {
		return nil, fmt.Errorf("unknown dimension %q", dimension)
	}
	if limit <= 0 || limit > 100 {
		limit = 10
	}
	scope, args := w.scope("")
	args = append(args, limit)
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`
		SELECT %[1]s AS value, count(*), count(*) FILTER (WHERE error_count > 0), COALESCE(avg(duration_ms), 0)::bigint,
		       count(*)::float / NULLIF(sum(count(*)) OVER (), 0)
		FROM rum_sessions WHERE %[2]s GROUP BY 1 HAVING %[1]s IS NOT NULL AND %[1]s <> '' ORDER BY 2 DESC, 1 ASC LIMIT $%[3]d`, col, scope, len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TopRow{}
	for rows.Next() {
		var t TopRow
		if err := rows.Scan(&t.Value, &t.Sessions, &t.ErrorSessions, &t.AvgDurationMs, &t.Share); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// AttributeFacet is one attribute key with the values seen in the window.
type AttributeFacet struct {
	Key    string           `json:"key"`
	Values []AttributeValue `json:"values"`
}

type AttributeValue struct {
	Value    string `json:"value"`
	Sessions int    `json:"sessions"`
}

// Attribute facets are capped so one runaway key cannot turn the filter
// into an unusable list or the response into megabytes.
const (
	maxAttributeKeys   = 25
	maxAttributeValues = 50
	maxAttributePairs  = 2000
)

// Attributes lists the keys and values a tenant recorded in the window, so a
// filter offers what exists instead of asking how a label was spelled.
func (s *Store) Attributes(ctx context.Context, w Window) ([]AttributeFacet, error) {
	w.Attributes = nil
	scope, args := w.scope("s")
	args = append(args, maxAttributePairs)
	rows, err := s.DB.Query(ctx, fmt.Sprintf(`
		SELECT kv.key, kv.value, count(*)::int FROM rum_sessions s, LATERAL jsonb_each_text(s.attributes) kv
		WHERE %s GROUP BY kv.key, kv.value ORDER BY kv.key, 3 DESC, kv.value LIMIT $%d`, scope, len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AttributeFacet{}
	index := map[string]int{}
	for rows.Next() {
		var key, value string
		var n int
		if err := rows.Scan(&key, &value, &n); err != nil {
			return nil, err
		}
		i, seen := index[key]
		if !seen {
			if len(out) >= maxAttributeKeys {
				continue
			}
			index[key] = len(out)
			out = append(out, AttributeFacet{Key: key, Values: []AttributeValue{}})
			i = len(out) - 1
		}
		if len(out[i].Values) >= maxAttributeValues {
			continue
		}
		out[i].Values = append(out[i].Values, AttributeValue{Value: value, Sessions: n})
	}
	return out, rows.Err()
}
