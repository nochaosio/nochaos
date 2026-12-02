package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// Event explorer over the tenant's ClickHouse (table oop.events, written by
// the Vector pipeline). Everything runs as the read-only "grafana" user;
// filters are bound as ClickHouse query parameters, never concatenated.

// Derived columns: optional, conventional fields of an event body. A path
// missing from the JSON column reads as an empty string through toString,
// never NULL, so
// each one is nullIf'ed or coalesce would never reach the next field.
const (
	evStatus = `lower(coalesce(nullIf(toString(body.status), ''), nullIf(toString(body.alert_type), ''), nullIf(toString(body.level), ''), nullIf(toString(body.severity), ''), ''))`
	evSource = `coalesce(nullIf(toString(body.source), ''), nullIf(toString(body.service), ''), '')`
	evTitle  = `coalesce(nullIf(toString(body.title), ''), nullIf(toString(body.message), ''), event_type)`
)

// sqlMaxRows caps what the SQL console returns.
const sqlMaxRows = 1000

// chMaxExecution is ClickHouse's own limit for one statement. It stays under
// the BFF client's 10 s timeout so ClickHouse stops the query itself (and
// says so) instead of running on after the client gave up.
const chMaxExecution = 9 * time.Second

// searchSteps are the windows an event search walks back through, newest
// first: ORDER BY timestamp DESC LIMIT n over the whole range makes
// ClickHouse match every row of every day (a text search over 7 days timed
// out), while the newest hour or day usually fills the page on its own.
var searchSteps = []time.Duration{time.Hour, 6 * time.Hour, 24 * time.Hour, 72 * time.Hour}

type chResult struct {
	Meta []struct {
		Name string `json:"name"`
		Type string `json:"type"`
	} `json:"meta"`
	Data       []map[string]json.RawMessage `json:"data"`
	Rows       int                          `json:"rows"`
	Statistics struct {
		Elapsed   float64 `json:"elapsed"`
		RowsRead  int64   `json:"rows_read"`
		BytesRead int64   `json:"bytes_read"`
	} `json:"statistics"`
}

// clickhouse runs one statement as the read-only user and decodes FORMAT JSON.
func (s *Server) clickhouse(ctx context.Context, tenant, sql string, params map[string]string, maxRows int) (*chResult, error) {
	limit := chMaxExecution
	if dl, ok := ctx.Deadline(); ok && time.Until(dl) < limit {
		limit = max(time.Until(dl), time.Second)
	}
	q := url.Values{
		"default_format":                          {"JSON"},
		"max_execution_time":                      {strconv.Itoa(int(math.Ceil(limit.Seconds())))},
		"max_result_rows":                         {strconv.Itoa(maxRows)},
		"result_overflow_mode":                    {"break"},
		"output_format_json_quote_64bit_integers": {"0"},
	}
	for k, v := range params {
		q.Set("param_"+k, v)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.backendURL(backends.Events.Name, tenant)+"/?"+q.Encode(), strings.NewReader(sql))
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-ClickHouse-User", "grafana")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("events database unreachable: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if resp.StatusCode != http.StatusOK {
		if bytes.Contains(body, []byte("TIMEOUT_EXCEEDED")) {
			return nil, fmt.Errorf("%w: %s", errQueryTimeout, bytes.TrimSpace(body))
		}
		// The store's memory ceiling: the question is too broad for this
		// account's events store, not a broken store.
		if bytes.Contains(body, []byte("MEMORY_LIMIT_EXCEEDED")) {
			return nil, fmt.Errorf("%w: %s", errQueryTooBroad, bytes.TrimSpace(body))
		}
		return nil, fmt.Errorf("%s", clickhouseMessage(body))
	}
	var out chResult
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("unexpected response from the events database")
	}
	return &out, nil
}

// eventFilter turns query-string filters into a WHERE clause plus bound
// parameters. env is a list of environments (env=a,b); an invalid one is an
// error for a 400.
func eventFilter(r *http.Request, rng time.Duration, skip string) (string, map[string]string, error) {
	in := r.URL.Query()
	where := []string{`timestamp >= now64(3) - INTERVAL {secs:UInt32} SECOND`}
	params := map[string]string{"secs": strconv.Itoa(int(rng.Seconds()))}
	add := func(name, expr string) {
		if v := in.Get(name); v != "" && name != skip {
			where = append(where, expr+` = {`+name+`:String}`)
			params[name] = v
		}
	}
	envList, err := envs.Parse(in.Get("env"))
	if err != nil {
		return "", nil, err
	}
	if skip != "env" {
		if f := envs.ClickHouseFilter("environment", "env", envList, params); f != "" {
			where = append(where, f)
		}
	}
	add("type", "event_type")
	add("status", evStatus)
	add("source", evSource)
	if q := strings.TrimSpace(in.Get("q")); q != "" {
		params["q"] = q
		if strings.ContainsRune(q, 0) {
			// NUL separates the two fields in search_text: a q holding one
			// could match across them, so it takes the slow, exact path.
			where = append(where, evTextLegacy)
		} else {
			where = append(where, evText)
			params["qlike"] = likeContains(q)
		}
	}
	return strings.Join(where, " AND "), params, nil
}

// Free-text search: q is a case-insensitive (ASCII, like
// positionCaseInsensitive) substring of the event type or of the body
// serialized as JSON. search_text holds lower(event_type || NUL || body
// JSON), materialized at insert with an ngrambf_v1 index (tenant-stack
// events.yaml), so ClickHouse neither serializes the JSON column per row nor
// reads granules whose n-grams cannot contain q. evTextLegacy is the same
// match computed from the columns themselves, for a table the new schema has
// not reached yet.
const (
	evText       = `search_text LIKE {qlike:String}`
	evTextLegacy = `(positionCaseInsensitive(event_type, {q:String}) > 0 OR positionCaseInsensitive(toJSONString(body), {q:String}) > 0)`
)

// likeContains is the LIKE pattern matching q anywhere in search_text:
// lowered the way ClickHouse's lower() does (ASCII only) and with LIKE's
// metacharacters escaped, so q stays a literal substring.
func likeContains(q string) string {
	var b strings.Builder
	b.WriteByte('%')
	for i := 0; i < len(q); i++ {
		c := q[i]
		switch {
		case c >= 'A' && c <= 'Z':
			c += 'a' - 'A'
		case c == '%' || c == '_' || c == '\\':
			b.WriteByte('\\')
		}
		b.WriteByte(c)
	}
	b.WriteByte('%')
	return b.String()
}

// eventsQuery runs an explorer statement and, when the tenant's table does not
// have search_text yet (ClickHouse not restarted with the new schema), runs it
// once more with the text filter computed from the columns.
func (s *Server) eventsQuery(ctx context.Context, tenant, sql string, params map[string]string, maxRows int) (*chResult, error) {
	res, err := s.clickhouse(ctx, tenant, sql, params, maxRows)
	if err != nil && strings.Contains(sql, evText) && strings.Contains(err.Error(), "search_text") &&
		(strings.Contains(err.Error(), "UNKNOWN_IDENTIFIER") || strings.Contains(err.Error(), "NO_SUCH_COLUMN_IN_TABLE")) {
		return s.clickhouse(ctx, tenant, strings.ReplaceAll(sql, evText, evTextLegacy), params, maxRows)
	}
	return res, err
}

func (s *Server) eventsSearch(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	where, params, err := eventFilter(r, rng, "")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Walk back window by window and stop once the page is full. The newest
	// window has no upper bound and the oldest keeps the range's own lower
	// bound, so together they cover exactly what one query would.
	edges := []time.Duration{}
	for _, d := range searchSteps {
		if d < rng {
			edges = append(edges, d)
		}
	}
	edges = append(edges, rng)
	// The windows share one budget: together they cost what the single query
	// did, so a search that matches little fails in the same time, not 5x.
	ctx, cancel := context.WithTimeout(r.Context(), chMaxExecution)
	defer cancel()
	now := time.Now()
	rows := []map[string]json.RawMessage{}
	for i, older := range edges {
		cond, p := where, maps.Clone(params)
		if i > 0 {
			cond += ` AND timestamp < fromUnixTimestamp64Milli({to:Int64})`
			p["to"] = strconv.FormatInt(now.Add(-edges[i-1]).UnixMilli(), 10)
		}
		if i < len(edges)-1 {
			cond += ` AND timestamp >= fromUnixTimestamp64Milli({from:Int64})`
			p["from"] = strconv.FormatInt(now.Add(-older).UnixMilli(), 10)
		}
		n := limit - len(rows)
		sql := fmt.Sprintf(`SELECT toUnixTimestamp64Milli(timestamp) AS ts, environment, event_type, %s AS status, %s AS source, %s AS title, toJSONString(body) AS body
		FROM oop.events WHERE %s ORDER BY timestamp DESC LIMIT %d`, evStatus, evSource, evTitle, cond, n)
		res, err := s.eventsQuery(ctx, sess.TenantID, sql, p, n)
		if err != nil {
			s.backendError(w, "events", err)
			return
		}
		rows = append(rows, res.Data...)
		if len(rows) >= limit {
			break
		}
	}
	writeJSON(w, http.StatusOK, rows)
}

func (s *Server) eventsFacets(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	facets := map[string]string{"type": "event_type", "env": "environment", "status": evStatus, "source": evSource}
	out := map[string]any{}
	for name, expr := range facets {
		// A facet ignores its own filter so the other values stay visible (like Datadog).
		where, params, err := eventFilter(r, rng, name)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		sql := fmt.Sprintf(`SELECT %s AS value, count() AS n FROM oop.events WHERE %s GROUP BY value ORDER BY n DESC LIMIT 20`, expr, where)
		res, err := s.eventsQuery(r.Context(), sess.TenantID, sql, params, 20)
		if err != nil {
			s.backendError(w, "events", err)
			return
		}
		out[name] = res.Data
	}
	where, params, err := eventFilter(r, rng, "")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := s.eventsQuery(r.Context(), sess.TenantID, `SELECT count() AS n FROM oop.events WHERE `+where, params, 1)
	if err != nil {
		s.backendError(w, "events", err)
		return
	}
	if len(res.Data) == 1 {
		out["total"] = res.Data[0]["n"]
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) eventsHistogram(w http.ResponseWriter, r *http.Request, sess Session) {
	window, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	step := int(rng.Seconds()) / 60
	if step < 10 {
		step = 10
	}
	where, params, err := eventFilter(r, rng, "")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	params["step"] = strconv.Itoa(step)
	sql := fmt.Sprintf(`SELECT toUnixTimestamp(toStartOfInterval(timestamp, INTERVAL {step:UInt32} SECOND)) AS t,
		multiIf(%[1]s IN ('error','critical','fatal','emergency','alert'), 'error', %[1]s IN ('warn','warning'), 'warning', %[1]s IN ('success','ok'), 'success', 'info') AS level,
		count() AS n FROM oop.events WHERE %[2]s GROUP BY t, level ORDER BY t`, evStatus, where)
	res, err := s.eventsQuery(r.Context(), sess.TenantID, sql, params, 10000)
	if err != nil {
		s.backendError(w, "events", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"range": window, "step_seconds": step, "buckets": res.Data})
}

// eventsSQL is the free-form console. The ClickHouse user is read-only
// (readonly=2, SELECT on oop.* only), so writes and DDL are refused by the
// database itself; the BFF adds time and size limits.
func (s *Server) eventsSQL(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Query string `json:"query"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	q := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(req.Query), ";"))
	if q == "" {
		writeError(w, http.StatusBadRequest, "query is empty")
		return
	}
	if len(q) > 20000 {
		writeError(w, http.StatusBadRequest, "query is too long")
		return
	}
	start := time.Now()
	res, err := s.clickhouse(r.Context(), sess.TenantID, q, nil, sqlMaxRows)
	if err != nil {
		// ClickHouse errors are the user's own query errors: show them as-is.
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// result_overflow_mode=break stops at a block boundary (65k rows and
	// more), not at the row limit itself.
	truncated := len(res.Data) > sqlMaxRows
	if truncated {
		res.Data = res.Data[:sqlMaxRows]
		res.Rows = sqlMaxRows
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"columns": res.Meta, "rows": res.Data, "row_count": res.Rows, "truncated": truncated,
		"elapsed_ms": time.Since(start).Milliseconds(), "rows_read": res.Statistics.RowsRead, "bytes_read": res.Statistics.BytesRead,
	})
}

var clickhouseVersion = regexp.MustCompile(`\s*\(version [^)]*\)`)

// clickhouseMessage keeps the part of a ClickHouse error a person can act on
// (what is wrong with the query) and drops what describes the server: its
// version, and the execution step it was in.
func clickhouseMessage(body []byte) string {
	msg := string(bytes.TrimSpace(body))
	if i := strings.Index(msg, ": While executing"); i > 0 {
		msg = msg[:i] + "."
	}
	return strings.TrimSpace(clickhouseVersion.ReplaceAllString(msg, ""))
}
