// Package rumstore is the PostgreSQL index of real user monitoring: one row
// per session with its aggregates, one row per page view with its Web
// Vitals, and the public replay links. The rrweb events themselves are in
// object storage (package objstore); this index is what makes searching
// and charting them cheap. Every query is keyed by tenant.
package rumstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
)

var ErrNotFound = errors.New("session not found")

// ErrDuplicate is returned by ApplyFlush when the batch's sequence number was
// already applied (a retry, or two copies racing): nothing was changed.
var ErrDuplicate = errors.New("batch already applied")

// MaxMissingSeqs bounds how many skipped sequence numbers a jump records. A
// larger jump means the SDK dropped batches for good; remembering them all
// would only grow the row.
const MaxMissingSeqs = 1000

type Store struct{ DB *pgxpool.Pool }

// State is the slice of a session the ingest path needs on every batch.
// Loading the full row (markers, chunks, urls) per request would move
// megabytes for nothing.
type State struct {
	SessionID  string
	TenantID   string
	Status     rum.Status
	StartedAt  time.Time
	NextSeq    int
	Missing    []int32 // sequence numbers skipped by a jump and not received yet
	ChunkCount int
	EventCount int
	SizeBytes  int64
	Replay     bool
}

// Seen reports whether batch seq was already applied to the session.
func (st *State) Seen(seq int) bool {
	if seq >= st.NextSeq {
		return false
	}
	for _, m := range st.Missing {
		if int(m) == seq {
			return false
		}
	}
	return true
}

// NewSession is what the first batch of a session establishes.
type NewSession struct {
	TenantID    string
	SessionID   string
	Environment string
	StartedAt   time.Time
	LastEventAt time.Time
	User        rum.User
	Client      rum.Client
	Country     string
	EntryURL    string
	Attributes  map[string]string
	Replay      bool
}

// EnsureSession creates the row for a new session, or returns the existing
// state. This is the concurrency-critical operation of the ingest path:
// several batches for the same brand-new session routinely arrive in
// parallel and only one may win the insert. ON CONFLICT DO UPDATE with a
// no-op assignment makes the statement always return a row, so there is no
// read-then-write race and no lock.
func (s *Store) EnsureSession(ctx context.Context, n NewSession) (*State, error) {
	var st State
	err := s.DB.QueryRow(ctx, `
		INSERT INTO rum_sessions (
			tenant_id, id, environment, status, started_at, last_event_at,
			user_id, user_email, user_name, anonymous,
			sdk, sdk_version, browser, browser_version, os, os_version, device_type, user_agent,
			screen_width, screen_height, language, timezone, country, entry_url, attributes, replay, search_text
		) VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
			$18, $19, $20, $21, $22, $23, $24, $25, $26)
		ON CONFLICT (tenant_id, id) DO UPDATE SET updated_at = rum_sessions.updated_at
		RETURNING id, tenant_id, status, started_at, next_seq, missing_seqs, chunk_count, event_count, size_bytes, replay`,
		n.TenantID, n.SessionID, n.Environment, n.StartedAt, n.LastEventAt,
		n.User.ID, n.User.Email, n.User.Name, n.User.Anonymous,
		n.Client.SDK, n.Client.SDKVersion, n.Client.Browser, n.Client.BrowserVersion, n.Client.OS, n.Client.OSVersion,
		string(n.Client.DeviceType), n.Client.UserAgent,
		n.Client.Screen.Width, n.Client.Screen.Height, n.Client.Language, n.Client.Timezone, n.Country, n.EntryURL,
		orEmptyJSON(n.Attributes), n.Replay, searchText(n),
	).Scan(&st.SessionID, &st.TenantID, &st.Status, &st.StartedAt, &st.NextSeq, &st.Missing, &st.ChunkCount, &st.EventCount, &st.SizeBytes, &st.Replay)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

// GetState loads the ingest-hot slice of a session.
func (s *Store) GetState(ctx context.Context, tenant, sessionID string) (*State, error) {
	var st State
	err := s.DB.QueryRow(ctx, `
		SELECT id, tenant_id, status, started_at, next_seq, missing_seqs, chunk_count, event_count, size_bytes, replay
		FROM rum_sessions WHERE tenant_id = $1 AND id = $2`, tenant, sessionID).
		Scan(&st.SessionID, &st.TenantID, &st.Status, &st.StartedAt, &st.NextSeq, &st.Missing, &st.ChunkCount, &st.EventCount, &st.SizeBytes, &st.Replay)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &st, nil
}

// Flush carries the aggregates produced by ingesting one batch.
type Flush struct {
	TenantID    string
	SessionID   string
	Environment string
	Seq         int
	LastEventAt time.Time
	DurationMs  int64
	EventsAdded int
	SizeAdded   int64

	// Nil means unchanged: a batch with no navigation must not clobber the
	// exit url.
	ExitURL    *string
	URLs       []string
	Markers    []rum.Marker
	Chunk      *rum.ChunkRef
	Counters   rum.Counters
	Attributes map[string]string
	User       *rum.User
	Vitals     *rum.WebVitals
	PageViews  []rum.PageView
}

// ApplyFlush folds one batch's aggregates into the session row. Every
// counter is a relative increment rather than an absolute value, so
// concurrent batches compose without a read-modify-write cycle; urls,
// markers and chunks are appended in SQL for the same reason.
func (s *Store) ApplyFlush(ctx context.Context, u Flush) error {
	// A nil slice marshals to `null`, and `markers || 'null'::jsonb` appends
	// a literal null that later decodes into an empty marker: a phantom pip
	// at 00:00 on every timeline.
	markersJSON := []byte(`[]`)
	if len(u.Markers) > 0 {
		b, err := json.Marshal(u.Markers)
		if err != nil {
			return err
		}
		markersJSON = b
	}
	chunkJSON := []byte(`[]`)
	if u.Chunk != nil {
		b, err := json.Marshal([]rum.ChunkRef{*u.Chunk})
		if err != nil {
			return err
		}
		chunkJSON = b
	}
	userID, userEmail, userName := "", "", ""
	var anonymous *bool
	if u.User != nil {
		userID, userEmail, userName = u.User.ID, u.User.Email, u.User.Name
		anon := u.User.Anonymous
		anonymous = &anon
	}
	// One transaction: the row, its page views and the search text move
	// together, so a reader never sees a batch half applied.
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `
		UPDATE rum_sessions SET
			last_event_at    = GREATEST(last_event_at, $3),
			duration_ms      = GREATEST(duration_ms, $4),
			-- A jump records the numbers it skipped; a late batch removes its own.
			missing_seqs     = CASE WHEN $5 >= next_seq
			                        THEN missing_seqs || ARRAY(SELECT generate_series(next_seq, $5 - 1) LIMIT 1000)::int[] -- MaxMissingSeqs
			                        ELSE array_remove(missing_seqs, $5::int) END,
			next_seq         = GREATEST(next_seq, $5 + 1),
			chunk_count      = chunk_count + CASE WHEN $6::jsonb = '[]'::jsonb THEN 0 ELSE 1 END,
			event_count      = event_count + $7,
			size_bytes       = size_bytes + $8,
			has_gaps         = cardinality(CASE WHEN $5 >= next_seq
			                        THEN missing_seqs || ARRAY(SELECT generate_series(next_seq, $5 - 1) LIMIT 1)::int[]
			                        ELSE array_remove(missing_seqs, $5::int) END) > 0 OR $9::bool,
			exit_url         = COALESCE($10, exit_url),
			-- Cap the url list: a single-page app with a query-string router
			-- can otherwise produce thousands of distinct urls per session.
			urls             = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM (SELECT unnest(urls || $11::text[]) AS x LIMIT 50) t),
			markers          = (
				SELECT COALESCE(jsonb_agg(m ORDER BY (m->>'t')::bigint), '[]'::jsonb)
				FROM (SELECT jsonb_array_elements(markers || $12::jsonb) AS m LIMIT 500) t
				WHERE jsonb_typeof(m) = 'object'
			),
			chunks           = chunks || $6::jsonb,
			error_count      = error_count      + $13,
			console_errors   = console_errors   + $14,
			network_errors   = network_errors   + $15,
			click_count      = click_count      + $16,
			rage_click_count = rage_click_count + $17,
			dead_click_count = dead_click_count + $18,
			navigation_count = navigation_count + $19,
			inactivity_ms    = inactivity_ms    + $20,
			attributes       = attributes || $21::jsonb,
			user_id          = COALESCE(NULLIF($22, ''), user_id),
			user_email       = COALESCE(NULLIF($23, ''), user_email),
			user_name        = COALESCE(NULLIF($24, ''), user_name),
			anonymous        = COALESCE($25, anonymous),
			-- Web Vitals keep the worst reading. GREATEST ignores NULLs, so a
			-- batch without a measurement leaves the column alone.
			lcp_ms           = GREATEST(lcp_ms,  $26),
			cls              = GREATEST(cls,     $27),
			inp_ms           = GREATEST(inp_ms,  $28),
			fcp_ms           = GREATEST(fcp_ms,  $29),
			ttfb_ms          = GREATEST(ttfb_ms, $30),
			updated_at       = now()
		-- Applied once: a batch below next_seq is accepted only to fill its own gap.
		WHERE tenant_id = $1 AND id = $2 AND ($5 >= next_seq OR $5::int = ANY(missing_seqs))`,
		u.TenantID, u.SessionID, u.LastEventAt, u.DurationMs, u.Seq,
		chunkJSON, u.EventsAdded, u.SizeAdded, false, u.ExitURL, u.URLs, markersJSON,
		u.Counters.Errors, u.Counters.ConsoleErrors, u.Counters.NetworkErrors, u.Counters.Clicks,
		u.Counters.RageClicks, u.Counters.DeadClicks, u.Counters.Navigations, u.Counters.InactivityMs,
		orEmptyJSON(u.Attributes), userID, userEmail, userName, anonymous,
		vital(u.Vitals, func(v *rum.WebVitals) *float64 { return v.LCPMs }),
		vital(u.Vitals, func(v *rum.WebVitals) *float64 { return v.CLS }),
		vital(u.Vitals, func(v *rum.WebVitals) *float64 { return v.INPMs }),
		vital(u.Vitals, func(v *rum.WebVitals) *float64 { return v.FCPMs }),
		vital(u.Vitals, func(v *rum.WebVitals) *float64 { return v.TTFBMs }),
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM rum_sessions WHERE tenant_id = $1 AND id = $2)`, u.TenantID, u.SessionID).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrDuplicate
		}
		return ErrNotFound
	}
	if err := upsertPageViews(ctx, tx, u); err != nil {
		return err
	}
	// The free-text haystack and the page count are refreshed from the
	// row's current state: a second cheap statement keeps the big UPDATE readable.
	if _, err := tx.Exec(ctx, `
		UPDATE rum_sessions SET
			search_text = lower(concat_ws(' ', id, user_id, user_email, user_name, browser, os, device_type, country,
				entry_url, exit_url, array_to_string(urls, ' '), (SELECT string_agg(value, ' ') FROM jsonb_each_text(attributes)))),
			page_count = (SELECT count(*) FROM rum_page_views pv WHERE pv.tenant_id = rum_sessions.tenant_id AND pv.session_id = rum_sessions.id)
		WHERE tenant_id = $1 AND id = $2`, u.TenantID, u.SessionID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func vital(v *rum.WebVitals, pick func(*rum.WebVitals) *float64) *float64 {
	if v == nil {
		return nil
	}
	return pick(v)
}

// upsertPageViews records the per-url RUM detail. The SDK reports a page
// several times as LCP and CLS settle, so each row is upserted and every
// metric keeps its worst value; one row per report would skew every
// percentile toward the early, optimistic readings.
func upsertPageViews(ctx context.Context, tx pgx.Tx, u Flush) error {
	var b pgx.Batch
	for _, pv := range u.PageViews {
		if pv.URL == "" {
			continue
		}
		b.Queue(`
			INSERT INTO rum_page_views (tenant_id, session_id, environment, url, started_at,
				lcp_ms, cls, inp_ms, fcp_ms, ttfb_ms, dom_content_loaded_ms, load_ms, transfer_bytes, navigation_type)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
			ON CONFLICT (tenant_id, session_id, url) DO UPDATE SET
				lcp_ms  = GREATEST(rum_page_views.lcp_ms,  EXCLUDED.lcp_ms),
				cls     = GREATEST(rum_page_views.cls,     EXCLUDED.cls),
				inp_ms  = GREATEST(rum_page_views.inp_ms,  EXCLUDED.inp_ms),
				fcp_ms  = GREATEST(rum_page_views.fcp_ms,  EXCLUDED.fcp_ms),
				ttfb_ms = GREATEST(rum_page_views.ttfb_ms, EXCLUDED.ttfb_ms),
				dom_content_loaded_ms = COALESCE(EXCLUDED.dom_content_loaded_ms, rum_page_views.dom_content_loaded_ms),
				load_ms = COALESCE(EXCLUDED.load_ms, rum_page_views.load_ms),
				transfer_bytes  = GREATEST(rum_page_views.transfer_bytes, EXCLUDED.transfer_bytes),
				navigation_type = COALESCE(NULLIF(EXCLUDED.navigation_type, ''), rum_page_views.navigation_type)`,
			u.TenantID, u.SessionID, u.Environment, pv.URL, pv.StartedAt,
			pv.Vitals.LCPMs, pv.Vitals.CLS, pv.Vitals.INPMs, pv.Vitals.FCPMs, pv.Vitals.TTFBMs,
			pv.DomContentLoadedMs, pv.LoadMs, pv.TransferBytes, pv.NavigationType)
	}
	if b.Len() == 0 {
		return nil
	}
	return tx.SendBatch(ctx, &b).Close()
}

// Close finalises a session. Its end is its last event, not the moment the
// close arrives: a tab idle for ten minutes before pagehide would otherwise
// report a duration far longer than anything the replay contains.
func (s *Store) Close(ctx context.Context, tenant, sessionID string, status rum.Status, closedAt time.Time, exitURL string) error {
	tag, err := s.DB.Exec(ctx, `
		UPDATE rum_sessions SET
			status      = $3,
			ended_at    = LEAST(last_event_at, $4),
			duration_ms = GREATEST(duration_ms, (EXTRACT(EPOCH FROM (LEAST(last_event_at, $4) - started_at)) * 1000)::bigint),
			exit_url    = COALESCE(NULLIF($5, ''), exit_url),
			updated_at  = now()
		WHERE tenant_id = $1 AND id = $2 AND status = 'active'`, tenant, sessionID, status, closedAt, exitURL)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateIdentity attaches a user to an in-flight session (a login halfway through).
func (s *Store) UpdateIdentity(ctx context.Context, tenant, sessionID string, u rum.User) error {
	tag, err := s.DB.Exec(ctx, `
		UPDATE rum_sessions SET
			user_id = COALESCE(NULLIF($3, ''), user_id), user_email = COALESCE(NULLIF($4, ''), user_email),
			user_name = COALESCE(NULLIF($5, ''), user_name), anonymous = false, updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, tenant, sessionID, u.ID, u.Email, u.Name)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// Get loads the complete indexed session, enough for the detail view
// without touching object storage.
func (s *Store) Get(ctx context.Context, tenant, sessionID string) (*rum.Session, error) {
	row := s.DB.QueryRow(ctx, `
		SELECT id, tenant_id, environment, status, started_at, last_event_at, ended_at, duration_ms,
		       chunk_count, event_count, size_bytes, has_gaps, replay,
		       user_id, user_email, user_name, anonymous,
		       sdk, sdk_version, browser, browser_version, os, os_version, device_type, user_agent,
		       screen_width, screen_height, language, timezone, country, entry_url, exit_url, urls,
		       error_count, console_errors, network_errors, click_count, rage_click_count, dead_click_count,
		       navigation_count, inactivity_ms, attributes, markers, chunks, lcp_ms, cls, inp_ms, fcp_ms, ttfb_ms
		FROM rum_sessions WHERE tenant_id = $1 AND id = $2`, tenant, sessionID)
	var (
		m          rum.Session
		deviceType string
		markers    []byte
		chunks     []byte
		vitals     rum.WebVitals
	)
	err := row.Scan(&m.SessionID, &m.TenantID, &m.Environment, &m.Status, &m.StartedAt, &m.LastEventAt, &m.EndedAt, &m.DurationMs,
		&m.ChunkCount, &m.EventCount, &m.SizeBytes, &m.HasGaps, &m.Replay,
		&m.User.ID, &m.User.Email, &m.User.Name, &m.User.Anonymous,
		&m.Client.SDK, &m.Client.SDKVersion, &m.Client.Browser, &m.Client.BrowserVersion, &m.Client.OS, &m.Client.OSVersion, &deviceType, &m.Client.UserAgent,
		&m.Client.Screen.Width, &m.Client.Screen.Height, &m.Client.Language, &m.Client.Timezone, &m.Country, &m.EntryURL, &m.ExitURL, &m.URLs,
		&m.Counters.Errors, &m.Counters.ConsoleErrors, &m.Counters.NetworkErrors, &m.Counters.Clicks, &m.Counters.RageClicks, &m.Counters.DeadClicks,
		&m.Counters.Navigations, &m.Counters.InactivityMs, &m.Attributes, &markers, &chunks,
		&vitals.LCPMs, &vitals.CLS, &vitals.INPMs, &vitals.FCPMs, &vitals.TTFBMs)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m.Client.DeviceType = rum.DeviceType(deviceType)
	if err := json.Unmarshal(markers, &m.Markers); err != nil {
		return nil, fmt.Errorf("decode markers of %s: %w", sessionID, err)
	}
	if err := json.Unmarshal(chunks, &m.Chunks); err != nil {
		return nil, fmt.Errorf("decode chunks of %s: %w", sessionID, err)
	}
	sortChunks(m.Chunks)
	if m.Markers == nil {
		m.Markers = []rum.Marker{}
	}
	if !vitals.Empty() {
		m.Vitals = &vitals
	}
	if m.PageViews, err = s.pageViews(ctx, tenant, sessionID); err != nil {
		return nil, err
	}
	return &m, nil
}

func (s *Store) pageViews(ctx context.Context, tenant, sessionID string) ([]rum.PageView, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT url, started_at, lcp_ms, cls, inp_ms, fcp_ms, ttfb_ms, dom_content_loaded_ms, load_ms, transfer_bytes, navigation_type
		FROM rum_page_views WHERE tenant_id = $1 AND session_id = $2 ORDER BY started_at`, tenant, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []rum.PageView{}
	for rows.Next() {
		var pv rum.PageView
		if err := rows.Scan(&pv.URL, &pv.StartedAt, &pv.Vitals.LCPMs, &pv.Vitals.CLS, &pv.Vitals.INPMs, &pv.Vitals.FCPMs, &pv.Vitals.TTFBMs,
			&pv.DomContentLoadedMs, &pv.LoadMs, &pv.TransferBytes, &pv.NavigationType); err != nil {
			return nil, err
		}
		out = append(out, pv)
	}
	return out, rows.Err()
}

// ExpireIdle closes sessions that went quiet, or ran past the hard age cap,
// and returns how many. Idempotent: safe on several API replicas.
func (s *Store) ExpireIdle(ctx context.Context, idle, maxAge time.Duration, limit int) (int64, error) {
	tag, err := s.DB.Exec(ctx, `
		UPDATE rum_sessions SET
			status = 'expired', ended_at = last_event_at,
			duration_ms = GREATEST(duration_ms, (EXTRACT(EPOCH FROM (last_event_at - started_at)) * 1000)::bigint),
			updated_at = now()
		WHERE (tenant_id, id) IN (
			SELECT tenant_id, id FROM rum_sessions
			WHERE status = 'active' AND (last_event_at < now() - $1::interval OR started_at < now() - $2::interval)
			LIMIT $3)`, idle, maxAge, limit)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// ExpiredDay is a tenant-day that aged out of the plan's sessions retention.
type ExpiredDay struct {
	TenantID string
	Day      time.Time
	Sessions int
}

// FindExpiredDays lists whole days of tenant older than retentionDays
// (the sessions retention its Limits give). Deletes are partition aligned:
// a prefix delete in the bucket and a range delete here.
func (s *Store) FindExpiredDays(ctx context.Context, tenant string, retentionDays, limit int) ([]ExpiredDay, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT r.tenant_id, date_trunc('day', r.started_at AT TIME ZONE 'UTC')::date AS day, count(*)
		FROM rum_sessions r
		WHERE r.tenant_id = $1 AND r.started_at < now() - make_interval(days => $2)
		GROUP BY 1, 2 ORDER BY 2 LIMIT $3`, tenant, retentionDays, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ExpiredDay
	for rows.Next() {
		var d ExpiredDay
		if err := rows.Scan(&d.TenantID, &d.Day, &d.Sessions); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// DeleteDay removes the index rows of one tenant-day.
func (s *Store) DeleteDay(ctx context.Context, tenant string, day time.Time) (int64, error) {
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
	tag, err := s.DB.Exec(ctx, `DELETE FROM rum_sessions WHERE tenant_id = $1 AND started_at >= $2 AND started_at < $3`,
		tenant, start, start.AddDate(0, 0, 1))
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// DeleteTenant removes every session of a tenant (account deletion).
func (s *Store) DeleteTenant(ctx context.Context, tenant string) (int64, error) {
	tag, err := s.DB.Exec(ctx, `DELETE FROM rum_sessions WHERE tenant_id = $1`, tenant)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// Erased is a session removed by an erasure request, with what the caller
// must delete in object storage.
type Erased struct {
	SessionID string
	StartedAt time.Time
}

// EraseUser deletes the sessions of a data subject (matched on the user id
// or e-mail the application identified them with) and returns them so the
// recordings can be deleted too.
func (s *Store) EraseUser(ctx context.Context, tenant, value string) ([]Erased, error) {
	rows, err := s.DB.Query(ctx, `
		DELETE FROM rum_sessions WHERE tenant_id = $1 AND (user_email = lower($2) OR user_id = $2)
		RETURNING id, started_at`, tenant, strings.TrimSpace(value))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Erased
	for rows.Next() {
		var e Erased
		if err := rows.Scan(&e.SessionID, &e.StartedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// StorageByTenant sums the stored recording bytes per tenant.
func (s *Store) StorageByTenant(ctx context.Context) (map[string]int64, error) {
	rows, err := s.DB.Query(ctx, `SELECT tenant_id, sum(size_bytes) FROM rum_sessions GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var t string
		var n int64
		if err := rows.Scan(&t, &n); err != nil {
			return nil, err
		}
		out[t] = n
	}
	return out, rows.Err()
}

// AddUsage folds ingested bytes and items into the usage tables the
// platform bills from (usage_minute is what the usage page charts;
// usage_day what the month total reads). Both are upserted as increments.
func (s *Store) AddUsage(ctx context.Context, tenant string, at time.Time, bytes, items int64) error {
	minute := at.UTC().Truncate(time.Minute)
	if _, err := s.DB.Exec(ctx, `
		INSERT INTO usage_minute (tenant_id, signal, ts, bytes, items) VALUES ($1, 'sessions', $2, $3, $4)
		ON CONFLICT (tenant_id, signal, ts) DO UPDATE SET bytes = usage_minute.bytes + EXCLUDED.bytes, items = usage_minute.items + EXCLUDED.items`,
		tenant, minute, bytes, items); err != nil {
		return err
	}
	_, err := s.DB.Exec(ctx, `
		INSERT INTO usage_day (tenant_id, signal, day, bytes, items) VALUES ($1, 'sessions', $2, $3, $4)
		ON CONFLICT (tenant_id, signal, day) DO UPDATE SET bytes = usage_day.bytes + EXCLUDED.bytes, items = usage_day.items + EXCLUDED.items`,
		tenant, minute.Format("2006-01-02"), bytes, items)
	return err
}

// MonthBytes is what the tenant ingested this month on the sessions signal.
func (s *Store) MonthBytes(ctx context.Context, tenant string) (int64, error) {
	var n int64
	err := s.DB.QueryRow(ctx, `SELECT coalesce(sum(bytes), 0) FROM usage_day
		WHERE tenant_id = $1 AND signal = 'sessions' AND day >= date_trunc('month', current_date)`, tenant).Scan(&n)
	return n, err
}

func searchText(n NewSession) string {
	var b strings.Builder
	for _, part := range []string{n.SessionID, n.User.ID, n.User.Email, n.User.Name, n.Client.Browser, n.Client.OS, string(n.Client.DeviceType), n.Country, n.EntryURL} {
		if part != "" {
			b.WriteString(strings.ToLower(part))
			b.WriteByte(' ')
		}
	}
	for _, v := range n.Attributes {
		b.WriteString(strings.ToLower(v))
		b.WriteByte(' ')
	}
	return strings.TrimSpace(b.String())
}

func orEmptyJSON(m map[string]string) []byte {
	if len(m) == 0 {
		return []byte(`{}`)
	}
	b, err := json.Marshal(m)
	if err != nil {
		return []byte(`{}`)
	}
	return b
}

// sortChunks orders chunks by sequence number. They are appended in arrival
// order, and a late batch arrives after a later one: streaming in
// arrival order would hand the player events out of order.
func sortChunks(c []rum.ChunkRef) {
	sort.SliceStable(c, func(i, j int) bool { return c[i].Seq < c[j].Seq })
}
