package api

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestSummarizeTrace(t *testing.T) {
	raw := `{"traceID":"abc","processes":{"p1":{"serviceName":"frontend"},"p2":{"serviceName":"payment"}},
	"spans":[
	 {"spanID":"2","operationName":"POST /charge","references":[{"refType":"CHILD_OF","spanID":"1"}],"startTime":1100,"duration":500,"processID":"p2","tags":[{"key":"error","value":"true"}]},
	 {"spanID":"1","operationName":"POST /cart","references":[],"startTime":1000,"duration":800,"processID":"p1","tags":[{"key":"http.response.status_code","value":"500"},{"key":"error","value":"unset"}]}
	]}`
	var tr jaegerTrace
	if err := json.Unmarshal([]byte(raw), &tr); err != nil {
		t.Fatal(err)
	}
	s := summarize(tr)
	if s.Service != "frontend" || s.Operation != "POST /cart" {
		t.Errorf("root = %s %s", s.Service, s.Operation)
	}
	if s.Duration != 800 || s.Start != 1000 || s.Spans != 2 || s.Errors != 1 || s.Status != "500" {
		t.Errorf("summary = %+v", s)
	}
	if s.Services["payment"] != 1 || s.Services["frontend"] != 1 {
		t.Errorf("services = %v", s.Services)
	}
}

// vtMemoryError is what VictoriaTraces v0.12 answers when a search window
// holds more traces than its per-query memory allows.
const vtMemoryError = `get trace list error: get trace id error: cannot calculate [sort by (_time) desc partition by (trace_id) limit 1], since it requires more than 25MB of memory`

type vtCall struct {
	start, end time.Time
	limit      int
}

// fakeVictoriaTraces answers each /traces search with answer(call) (status
// and body) and records the window of every call.
func fakeVictoriaTraces(t *testing.T, rng string, answer func(n int, c vtCall) (int, string), calls *[]vtCall) *Server {
	t.Helper()
	var mu sync.Mutex
	be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/select/jaeger/api/traces" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		q := r.URL.Query()
		start, _ := strconv.ParseInt(q.Get("start"), 10, 64)
		end, _ := strconv.ParseInt(q.Get("end"), 10, 64)
		limit, _ := strconv.Atoi(q.Get("limit"))
		c := vtCall{time.UnixMicro(start), time.UnixMicro(end), limit}
		mu.Lock()
		*calls = append(*calls, c)
		n := len(*calls)
		mu.Unlock()
		code, body := answer(n, c)
		w.WriteHeader(code)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(be.Close)
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
	s.backendURL = func(component, tenant string) string { return be.URL }
	s.parseRangeFn = func(*http.Request, string) (string, error) { return rng, nil }
	return s
}

// tracesBody is a Jaeger search answer with n one-span traces named prefix-i.
func tracesBody(prefix string, n int, at time.Time) string {
	rows := make([]string, n)
	for i := range rows {
		rows[i] = fmt.Sprintf(`{"traceID":"%s-%d","processes":{"p1":{"serviceName":"svc"}},"spans":[{"spanID":"1","operationName":"GET /","startTime":%d,"duration":10,"processID":"p1"}]}`,
			prefix, i, at.UnixMicro()-int64(i))
	}
	return `{"data":[` + strings.Join(rows, ",") + `]}`
}

func traceSearchReq(s *Server, query string) (*httptest.ResponseRecorder, []TraceSummary) {
	rec := httptest.NewRecorder()
	s.traceSearch(rec, httptest.NewRequest(http.MethodGet, "/api/traces/search?service=svc&"+query, nil), Session{TenantID: "abcdefgh"})
	var rows []TraceSummary
	_ = json.Unmarshal(rec.Body.Bytes(), &rows)
	return rec, rows
}

func TestTraceSearchStopsWhenThePageIsFull(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		return 200, tracesBody(fmt.Sprint("w", n), c.limit, c.end)
	}, &calls)
	before := time.Now()
	rec, rows := traceSearchReq(s, "limit=50")
	if rec.Code != 200 || len(rows) != 50 || len(calls) != 1 {
		t.Fatalf("code %d, %d rows, %d calls: %s", rec.Code, len(rows), len(calls), rec.Body)
	}
	// One minute, ending where VictoriaTraces' latency offset starts.
	c := calls[0]
	if c.end.Sub(c.start) != traceSearchFirst || c.end.After(before.Add(-vtLatencyOffset).Add(time.Second)) || c.limit != 50 {
		t.Fatalf("first window %v .. %v limit %d", c.start, c.end, c.limit)
	}
}

func TestTraceSearchWalksBackThroughTheRange(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		return 200, tracesBody(fmt.Sprint("w", n), 3, c.end)
	}, &calls)
	before := time.Now()
	rec, rows := traceSearchReq(s, "limit=100")
	// 1m, 4m, 16m, then the rest of the hour (64m clipped to the range).
	if rec.Code != 200 || len(rows) != 12 || len(calls) != 4 {
		t.Fatalf("code %d, %d rows, %d calls", rec.Code, len(rows), len(calls))
	}
	for i, c := range calls {
		if i > 0 && !c.end.Equal(calls[i-1].start) {
			t.Errorf("window %d does not end where %d started", i, i-1)
		}
		if want := 100 - 3*i; c.limit != want {
			t.Errorf("window %d asks for %d traces, want %d", i, c.limit, want)
		}
		if i < 3 && c.end.Sub(c.start) != traceSearchFirst<<(2*i) {
			t.Errorf("window %d is %v wide", i, c.end.Sub(c.start))
		}
	}
	if oldest := calls[3].start; oldest.Before(before.Add(-time.Hour-time.Second)) || oldest.After(before.Add(-time.Hour+time.Second)) {
		t.Errorf("last window starts at %v, want the start of the range", oldest)
	}
	for i := 1; i < len(rows); i++ {
		if rows[i].Start > rows[i-1].Start {
			t.Fatalf("rows not newest first")
		}
	}
}

func TestTraceSearchShrinksTheWindowOfABusyService(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		if c.end.Sub(c.start) > 15*time.Second {
			return http.StatusBadRequest, vtMemoryError
		}
		return 200, tracesBody(fmt.Sprint("w", n), c.limit, c.end)
	}, &calls)
	rec, rows := traceSearchReq(s, "limit=50")
	if rec.Code != 200 || len(rows) != 50 {
		t.Fatalf("code %d, %d rows: %s", rec.Code, len(rows), rec.Body)
	}
	// 1m is refused, a quarter of it (15s) answers.
	if len(calls) != 2 || calls[1].end.Sub(calls[1].start) != 15*time.Second || !calls[1].end.Equal(calls[0].end) {
		t.Fatalf("calls %+v", calls)
	}
}

func TestTraceSearchNeverGrowsPastARefusedWindow(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		if c.end.Sub(c.start) > 15*time.Second {
			return http.StatusBadRequest, vtMemoryError
		}
		return 200, tracesBody(fmt.Sprint("w", n), 10, c.end)
	}, &calls)
	rec, rows := traceSearchReq(s, "limit=30")
	if rec.Code != 200 || len(rows) != 30 {
		t.Fatalf("code %d, %d rows: %s", rec.Code, len(rows), rec.Body)
	}
	// 1m refused, then three 15s windows: never the refused width again.
	if len(calls) != 4 {
		t.Fatalf("%d calls: %+v", len(calls), calls)
	}
}

func TestTraceSearchTooManyTracesIsAnHonestError(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(int, vtCall) (int, string) {
		return http.StatusBadRequest, vtMemoryError
	}, &calls)
	rec, _ := traceSearchReq(s, "limit=50")
	if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "too many traces in this time range") {
		t.Fatalf("code %d: %s", rec.Code, rec.Body)
	}
	// 60s, 15s, then the 5s floor.
	if len(calls) != 3 || calls[2].end.Sub(calls[2].start) != traceSearchMinWindow {
		t.Fatalf("calls %+v", calls)
	}
}

func TestTraceSearchKeepsTheNewestTracesWhenOlderWindowsFail(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		if n == 1 {
			return 200, tracesBody("new", 5, c.end)
		}
		return http.StatusBadRequest, vtMemoryError
	}, &calls)
	rec, rows := traceSearchReq(s, "limit=50")
	if rec.Code != 200 || len(rows) != 5 || rec.Header().Get("X-Results-Partial") != "true" {
		t.Fatalf("code %d, %d rows, partial %q: %s", rec.Code, len(rows), rec.Header().Get("X-Results-Partial"), rec.Body)
	}
}

func TestTraceSearchOtherBackendErrorsStayBadGateway(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(int, vtCall) (int, string) {
		return http.StatusBadRequest, "cannot parse query"
	}, &calls)
	rec, _ := traceSearchReq(s, "limit=50")
	if rec.Code != http.StatusBadGateway || len(calls) != 1 {
		t.Fatalf("code %d, %d calls: %s", rec.Code, len(calls), rec.Body)
	}
}

func TestTraceSearchDropsTracesFoundTwice(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "15m", func(n int, c vtCall) (int, string) {
		// Every window finds the same trace (it crosses the edges).
		return 200, tracesBody("same", 1, c.end)
	}, &calls)
	rec, rows := traceSearchReq(s, "limit=50")
	if rec.Code != 200 || len(rows) != 1 || len(calls) < 2 {
		t.Fatalf("code %d, %d rows, %d calls", rec.Code, len(rows), len(calls))
	}
}

func TestTraceSearchShrinksAWindowThatIsTooSlow(t *testing.T) {
	var calls []vtCall
	s := fakeVictoriaTraces(t, "1h", func(n int, c vtCall) (int, string) {
		if c.end.Sub(c.start) > 15*time.Second {
			time.Sleep(traceWindowBudget + 200*time.Millisecond) // a dense minute on a small CPU
		}
		return 200, tracesBody(fmt.Sprint("w", n), c.limit, c.end)
	}, &calls)
	start := time.Now()
	rec, rows := traceSearchReq(s, "limit=50")
	if rec.Code != http.StatusOK || len(rows) != 50 {
		t.Fatalf("code %d, %d rows: %s", rec.Code, len(rows), rec.Body.String())
	}
	if len(calls) != 2 || calls[1].end.Sub(calls[1].start) != traceSearchFirst/traceSearchGrowth {
		t.Errorf("windows %v, want the minute then a quarter of it", calls)
	}
	if took := time.Since(start); took > traceSearchBudget/2 {
		t.Errorf("took %s", took)
	}
}

// Issue #66 (#94 item 7): a trace search lists before the id lookup finds
// it. A miss for a young trace (start_us younger than 2 minutes, or no time)
// is 404 with pending=true; an older one keeps the retention message.
func TestTraceGetPendingWhileFresh(t *testing.T) {
	for _, backend := range []struct {
		name string
		code int
		body string
	}{{"backend 404", 404, `{"errors":[{"code":404,"msg":"trace not found"}]}`}, {"empty data", 200, `{"data":[]}`}} {
		be := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !strings.HasSuffix(r.URL.Path, "/traces/0123456789abcdef0123456789abcdef") {
				t.Errorf("path %s", r.URL.Path)
			}
			w.WriteHeader(backend.code)
			_, _ = io.WriteString(w, backend.body)
		}))
		s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), client: be.Client()}
		s.backendURL = func(component, tenant string) string { return be.URL }
		now := time.Now()
		for _, c := range []struct {
			query   string
			pending bool
		}{
			{"", true},
			{"?start_us=" + strconv.FormatInt(now.Add(-20*time.Second).UnixMicro(), 10), true},
			{"?start_us=" + strconv.FormatInt(now.Add(time.Minute).UnixMicro(), 10), true},
			{"?start_us=" + strconv.FormatInt(now.Add(-3*time.Minute).UnixMicro(), 10), false},
			{"?start_us=nope", false},
		} {
			req := httptest.NewRequest(http.MethodGet, "/api/traces/0123456789abcdef0123456789abcdef"+c.query, nil)
			req.SetPathValue("id", "0123456789abcdef0123456789abcdef")
			rec := httptest.NewRecorder()
			s.traceGet(rec, req, Session{TenantID: "abcdefgh"})
			var body struct {
				Error   string `json:"error"`
				Pending bool   `json:"pending"`
			}
			_ = json.Unmarshal(rec.Body.Bytes(), &body)
			retention := strings.Contains(body.Error, "retention")
			if rec.Code != 404 || body.Pending != c.pending || retention == c.pending {
				t.Errorf("%s %q: %d %s", backend.name, c.query, rec.Code, rec.Body)
			}
		}
		be.Close()
	}
}
