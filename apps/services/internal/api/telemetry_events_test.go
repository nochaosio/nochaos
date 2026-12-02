package api

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// fakeClickHouse answers every statement with perQuery rows (or with the
// error body when it is set; prefixed with "search_text:" it only fails the
// statements that use that column) and records the query string of each call,
// with the statement itself under "sql".
func fakeClickHouse(t *testing.T, perQuery int, errBody string, calls *[]url.Values) *Server {
	t.Helper()
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		v := r.URL.Query()
		sql, _ := io.ReadAll(r.Body)
		v.Set("sql", string(sql))
		*calls = append(*calls, v)
		if errBody != "" && (!strings.HasPrefix(errBody, "search_text:") || strings.Contains(string(sql), "search_text")) {
			errBody := strings.TrimPrefix(errBody, "search_text:")
			http.Error(w, errBody, http.StatusInternalServerError)
			return
		}
		n, _ := strconv.Atoi(r.URL.Query().Get("max_result_rows"))
		n = min(n, perQuery)
		rows := make([]string, n)
		for i := range rows {
			rows[i] = fmt.Sprintf(`{"ts":%d,"event_type":"deploy"}`, i)
		}
		_, _ = io.WriteString(w, `{"meta":[],"data":[`+strings.Join(rows, ",")+`],"rows":`+strconv.Itoa(n)+`}`)
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return "7d", nil }
	return s
}

func search(s *Server, query string) (*httptest.ResponseRecorder, []map[string]any) {
	rec := httptest.NewRecorder()
	s.eventsSearch(rec, httptest.NewRequest(http.MethodGet, "/api/events/search?range=7d&"+query, nil), Session{TenantID: "abcdefgh"})
	var rows []map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &rows)
	return rec, rows
}

func TestEventsSearchStopsWhenThePageIsFull(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 1000, "", &calls)
	rec, rows := search(s, "q=deploy&limit=50")
	if rec.Code != 200 || len(rows) != 50 {
		t.Fatalf("code %d, %d rows: %s", rec.Code, len(rows), rec.Body)
	}
	// The newest hour filled the page: no other window is scanned.
	if len(calls) != 1 || calls[0].Get("param_from") == "" || calls[0].Get("param_to") != "" || calls[0].Get("param_q") != "deploy" {
		t.Fatalf("calls %v", calls)
	}
	if v, _ := strconv.Atoi(calls[0].Get("max_execution_time")); v < 1 || v > 9 {
		t.Errorf("max_execution_time %d must stay under the client timeout", v)
	}
}

func TestEventsSearchWalksBackThroughTheRange(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 3, "", &calls)
	rec, rows := search(s, "limit=100")
	// 1h, 6h, 24h, 3d and the rest of the 7d range.
	if rec.Code != 200 || len(rows) != 15 || len(calls) != 5 {
		t.Fatalf("code %d, %d rows, %d calls", rec.Code, len(rows), len(calls))
	}
	for i, c := range calls {
		if (i == 0) != (c.Get("param_to") == "") || (i == 4) != (c.Get("param_from") == "") {
			t.Errorf("window %d bounds: from=%q to=%q", i, c.Get("param_from"), c.Get("param_to"))
		}
		if i > 0 && c.Get("param_to") != calls[i-1].Get("param_from") {
			t.Errorf("window %d does not start where %d ended", i, i-1)
		}
		if want := strconv.Itoa(100 - 3*i); c.Get("max_result_rows") != want {
			t.Errorf("window %d asks for %s rows, want %s", i, c.Get("max_result_rows"), want)
		}
	}
}

// A query cut by its time limit is 422 with advice, not 504: Cloudflare would
// replace a 504's body and the advice would be lost.
func TestEventsSearchTimeoutSaysWhatToChange(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 0, "Code: 159. DB::Exception: Timeout exceeded: elapsed 9.0 seconds, maximum: 9. (TIMEOUT_EXCEEDED)", &calls)
	rec, _ := search(s, "q=cart")
	if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "took too long") || strings.Contains(rec.Body.String(), "unavailable") {
		t.Fatalf("code %d: %s", rec.Code, rec.Body)
	}
}

func TestEventsSearchUsesTheIndexedTextColumn(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 1000, "", &calls)
	rec, _ := search(s, "q="+url.QueryEscape(" Checkout 7_100% ")+"&limit=10")
	if rec.Code != 200 || len(calls) != 1 {
		t.Fatalf("code %d, %d calls: %s", rec.Code, len(calls), rec.Body)
	}
	c := calls[0]
	// Lowered like ClickHouse's lower(), LIKE metacharacters literal, trimmed.
	if c.Get("param_qlike") != `%checkout 7\_100\%%` {
		t.Errorf("qlike %q", c.Get("param_qlike"))
	}
	if !strings.Contains(c.Get("sql"), "search_text LIKE {qlike:String}") || strings.Contains(c.Get("sql"), "toJSONString(body), {q") {
		t.Errorf("text filter must use search_text, not serialize the body: %s", c.Get("sql"))
	}
}

func TestEventsSearchFallsBackWithoutTheTextColumn(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 1000, "search_text:Code: 47. DB::Exception: Unknown expression or function identifier `search_text` in scope SELECT ... (UNKNOWN_IDENTIFIER)", &calls)
	rec, rows := search(s, "q=Cart&limit=10")
	if rec.Code != 200 || len(rows) != 10 || len(calls) != 2 {
		t.Fatalf("code %d, %d rows, %d calls: %s", rec.Code, len(rows), len(calls), rec.Body)
	}
	if sql := calls[1].Get("sql"); strings.Contains(sql, "search_text") || !strings.Contains(sql, "positionCaseInsensitive(toJSONString(body), {q:String})") || calls[1].Get("param_q") != "Cart" {
		t.Errorf("retry must compute the match from the columns: %s", sql)
	}
}

func TestEventsOtherErrorsAreNotRetried(t *testing.T) {
	var calls []url.Values
	s := fakeClickHouse(t, 0, "Code: 241. DB::Exception: Memory limit exceeded while reading search_text. (MEMORY_LIMIT_EXCEEDED)", &calls)
	rec, _ := search(s, "q=cart")
	if rec.Code == 200 || len(calls) != 1 {
		t.Fatalf("code %d, %d calls", rec.Code, len(calls))
	}
}

func TestEventFilterTextSearch(t *testing.T) {
	for _, tc := range []struct{ q, where, like string }{
		{"", "", ""},
		{"Deploy", evText, "%deploy%"},
		{`a\b`, evText, `%a\\b%`},
		{"Ação", evText, "%ação%"}, // non-ASCII kept as is, like lower() and positionCaseInsensitive
		{"a\x00b", evTextLegacy, ""},
	} {
		r := httptest.NewRequest(http.MethodGet, "/api/events/search?q="+url.QueryEscape(tc.q), nil)
		where, params, _ := eventFilter(r, time.Hour, "")
		if tc.where != "" && !strings.Contains(where, tc.where) || tc.where == "" && strings.Contains(where, "LIKE") {
			t.Errorf("q %q: where %s", tc.q, where)
		}
		if params["qlike"] != tc.like {
			t.Errorf("q %q: qlike %q, want %q", tc.q, params["qlike"], tc.like)
		}
	}
}

// What the user reads from a ClickHouse error never names the server's
// version or its execution step, and a memory ceiling is "narrow the query".
func TestEventsErrorsHideTheServer(t *testing.T) {
	got := clickhouseMessage([]byte("Code: 47. DB::Exception: Unknown expression or function identifier `x` in scope SELECT x FROM oop.events. (UNKNOWN_IDENTIFIER) (version 26.3.50.11 (official build))"))
	if strings.Contains(got, "version") || !strings.Contains(got, "Unknown expression") {
		t.Fatalf("message: %q", got)
	}
	got = clickhouseMessage([]byte("Code: 395. DB::Exception: boom: While executing MergeTreeSelect(pool: ReadPool, algorithm: Thread). (X) (version 26.3 (official build))"))
	if strings.Contains(got, "MergeTreeSelect") || strings.Contains(got, "version") {
		t.Fatalf("message: %q", got)
	}
	var calls []url.Values
	s := fakeClickHouse(t, 0, "Code: 241. DB::Exception: (total) memory limit exceeded: would use 383.65 MiB, current RSS: 603.87 MiB, maximum: 600.00 MiB. (MEMORY_LIMIT_EXCEEDED) (version 26.3.50.11 (official build))", &calls)
	rec, _ := search(s, "q=cart")
	if rec.Code != 422 || strings.Contains(rec.Body.String(), "RSS") || strings.Contains(rec.Body.String(), "version") {
		t.Fatalf("code %d body %s", rec.Code, rec.Body.String())
	}
}
