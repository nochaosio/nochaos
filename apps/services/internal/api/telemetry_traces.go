package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// Trace explorer backed by the Jaeger query API that VictoriaTraces serves
// at /select/jaeger/api. The portal renders search results and the span
// waterfall natively; the tenant always comes from the session.

type jaegerKV struct {
	Key   string `json:"key"`
	Type  string `json:"type"`
	Value any    `json:"value"`
}

type jaegerSpan struct {
	TraceID       string `json:"traceID"`
	SpanID        string `json:"spanID"`
	OperationName string `json:"operationName"`
	References    []struct {
		RefType string `json:"refType"`
		SpanID  string `json:"spanID"`
	} `json:"references"`
	StartTime int64      `json:"startTime"` // microseconds
	Duration  int64      `json:"duration"`  // microseconds
	Tags      []jaegerKV `json:"tags"`
	Logs      []struct {
		Timestamp int64      `json:"timestamp"`
		Fields    []jaegerKV `json:"fields"`
	} `json:"logs"`
	ProcessID string `json:"processID"`
}

type jaegerTrace struct {
	TraceID   string       `json:"traceID"`
	Spans     []jaegerSpan `json:"spans"`
	Processes map[string]struct {
		ServiceName string     `json:"serviceName"`
		Tags        []jaegerKV `json:"tags"`
	} `json:"processes"`
}

// internalTags are platform attributes the customer never needs to see.
var internalTags = map[string]bool{"tenant.id": true}

func (s *Server) jaeger(ctx context.Context, tenant, path string, q url.Values, out any) error {
	u := s.backendURL(backends.Traces.Name, tenant) + "/select/jaeger/api" + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		st := &backendStatusError{Backend: "traces", Code: resp.StatusCode}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		if bytes.Contains(body, []byte("of memory")) && bytes.Contains(body, []byte("requires more than")) {
			return fmt.Errorf("%w: %w", errQueryTooBroad, st)
		}
		return st
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (s *Server) traceServices(w http.ResponseWriter, r *http.Request, sess Session) {
	var body struct {
		Data []string `json:"data"`
	}
	if err := s.jaeger(r.Context(), sess.TenantID, "/services", nil, &body); err != nil {
		s.backendError(w, "traces", err)
		return
	}
	if body.Data == nil {
		body.Data = []string{}
	}
	sort.Strings(body.Data)
	writeJSON(w, http.StatusOK, body.Data)
}

func (s *Server) traceOperations(w http.ResponseWriter, r *http.Request, sess Session) {
	svc := r.URL.Query().Get("service")
	if svc == "" {
		writeJSON(w, http.StatusOK, []string{})
		return
	}
	var body struct {
		Data []string `json:"data"`
	}
	if err := s.jaeger(r.Context(), sess.TenantID, "/services/"+url.PathEscape(svc)+"/operations", nil, &body); err != nil {
		s.backendError(w, "traces", err)
		return
	}
	if body.Data == nil {
		body.Data = []string{}
	}
	sort.Strings(body.Data)
	writeJSON(w, http.StatusOK, body.Data)
}

// TraceSummary is one row of the trace search results.
type TraceSummary struct {
	TraceID   string         `json:"trace_id"`
	Service   string         `json:"service"`
	Operation string         `json:"operation"`
	Start     int64          `json:"start_us"`
	Duration  int64          `json:"duration_us"`
	Spans     int            `json:"spans"`
	Errors    int            `json:"errors"`
	Services  map[string]int `json:"services"`
	Status    string         `json:"status_code,omitempty"`
}

func isErrorSpan(sp jaegerSpan) bool {
	for _, t := range sp.Tags {
		v := fmt.Sprint(t.Value)
		if (t.Key == "error" && v == "true") || (t.Key == "otel.status_code" && v == "ERROR") {
			return true
		}
	}
	return false
}

func tagValue(sp jaegerSpan, key string) string {
	for _, t := range sp.Tags {
		if t.Key == key {
			return fmt.Sprint(t.Value)
		}
	}
	return ""
}

func summarize(t jaegerTrace) TraceSummary {
	sum := TraceSummary{TraceID: t.TraceID, Spans: len(t.Spans), Services: map[string]int{}}
	if len(t.Spans) == 0 {
		return sum
	}
	var root *jaegerSpan
	minStart, maxEnd := t.Spans[0].StartTime, int64(0)
	for i := range t.Spans {
		sp := &t.Spans[i]
		sum.Services[t.Processes[sp.ProcessID].ServiceName]++
		if isErrorSpan(*sp) {
			sum.Errors++
		}
		if sp.StartTime < minStart {
			minStart = sp.StartTime
		}
		if e := sp.StartTime + sp.Duration; e > maxEnd {
			maxEnd = e
		}
		if len(sp.References) == 0 && (root == nil || sp.StartTime < root.StartTime) {
			root = sp
		}
	}
	if root == nil {
		// Partial trace: the earliest span stands in for the root.
		for i := range t.Spans {
			if root == nil || t.Spans[i].StartTime < root.StartTime {
				root = &t.Spans[i]
			}
		}
	}
	sum.Service = t.Processes[root.ProcessID].ServiceName
	sum.Operation = root.OperationName
	sum.Start = minStart
	sum.Duration = maxEnd - minStart
	sum.Status = tagValue(*root, "http.response.status_code")
	return sum
}

// Trace search walks back through the range in growing windows, newest
// first, and stops once the page is full. VictoriaTraces finds trace ids with
// `last 1 by (_time) partition by (trace_id)` over its whole time filter, so
// its memory grows with the number of traces in the window, not with limit:
// a busy service (300k traces a minute) made one query over the hour fail
// with "requires more than 25MB of memory". Its own split starts at one
// minute, which is already too much for such a service, so the windows here
// start at a minute and shrink further whenever the backend refuses one. With
// enough memory it does not refuse, it just takes too long on its CPU limit
// (a 1536Mi/500m tenant spent over 10 s on that minute), so a window that runs
// out of its own time shrinks the same way.
const (
	traceSearchFirst     = time.Minute
	traceSearchGrowth    = 4
	traceSearchMinWindow = 5 * time.Second
	// traceSearchBudget is shared by every window: together they cost what
	// the single query did, so a search that finds little fails just as fast.
	traceSearchBudget = 10 * time.Second
	// traceWindowBudget bounds one window, leaving room for smaller ones.
	traceWindowBudget = 2500 * time.Millisecond
	// vtLatencyOffset is VictoriaTraces' -search.latencyOffset (default 30s):
	// newer spans are not searchable yet, so the walk starts that far back
	// instead of spending its first window on nothing.
	vtLatencyOffset = 30 * time.Second
)

func (s *Server) traceSearch(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	in := r.URL.Query()
	svc := in.Get("service")
	if svc == "" {
		writeError(w, http.StatusBadRequest, "service is required")
		return
	}
	limit, _ := strconv.Atoi(in.Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	env, ok := queryEnvs(w, r)
	if !ok {
		return
	}
	q := url.Values{"service": {svc}}
	if op := in.Get("operation"); op != "" {
		q.Set("operation", op)
	}
	if in.Get("errors") == "true" {
		q.Set("tags", `{"error":"true"}`)
	}
	for _, k := range []string{"minDuration", "maxDuration"} {
		if v := in.Get(k); v != "" {
			if _, err := time.ParseDuration(v); err != nil {
				writeError(w, http.StatusBadRequest, k+" must be a duration such as 250ms or 1.5s")
				return
			}
			q.Set(k, v)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), traceSearchBudget)
	defer cancel()
	now := time.Now()
	oldest := now.Add(-rng)
	end := now.Add(-vtLatencyOffset)
	// start/end (unix seconds) narrow the walk to a moment, e.g. a point
	// clicked on a RED chart. They stay inside the range and the plan.
	if from, to, ok, err := searchWindow(in.Get("start"), in.Get("end")); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	} else if ok {
		if from.After(oldest) {
			oldest = from
		}
		if to.Before(end) {
			end = to
		}
		if !end.After(oldest) {
			writeJSON(w, http.StatusOK, []TraceSummary{})
			return
		}
	}
	width, ceiling := traceSearchFirst, rng
	seen := map[string]bool{}
	out := []TraceSummary{}
	for end.After(oldest) && len(out) < limit {
		start := end.Add(-width)
		if start.Before(oldest) {
			start = oldest
		}
		fetch := limit - len(out)
		if len(env) > 0 {
			fetch = min(fetch*4, 1000) // filtered below by the resource environment
		}
		q.Set("limit", strconv.Itoa(fetch))
		q.Set("start", strconv.FormatInt(start.UnixMicro(), 10))
		q.Set("end", strconv.FormatInt(end.UnixMicro(), 10))
		var body struct {
			Data []jaegerTrace `json:"data"`
		}
		wctx, wcancel := context.WithTimeout(ctx, traceWindowBudget)
		err := s.jaeger(wctx, sess.TenantID, "/traces", q, &body)
		wcancel()
		if err != nil {
			slow := isTimeout(err) && ctx.Err() == nil // this window's time, not the whole budget
			if (errors.Is(err, errQueryTooBroad) || slow) && end.Sub(start) > traceSearchMinWindow {
				// Too many traces in this window: retry a quarter of it and
				// never grow past that again.
				ceiling = max(end.Sub(start)/traceSearchGrowth, traceSearchMinWindow)
				width = ceiling
				continue
			}
			if len(out) > 0 && (errors.Is(err, errQueryTooBroad) || isTimeout(err)) {
				// The newest traces are already found: show them rather than
				// failing the page over the older ones.
				w.Header().Set("X-Results-Partial", "true")
				break
			}
			s.backendError(w, "traces", err)
			return
		}
		for _, t := range body.Data {
			if seen[t.TraceID] || (len(env) > 0 && !traceInEnvs(t, env)) {
				continue
			}
			// A trace that crosses a window edge is found by both windows.
			seen[t.TraceID] = true
			out = append(out, summarize(t))
		}
		end = start
		width = min(width*traceSearchGrowth, ceiling)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Start > out[j].Start })
	if len(out) > limit {
		out = out[:limit]
	}
	writeJSON(w, http.StatusOK, out)
}

// traceInEnv reports whether any span of the trace belongs to the environment
// (resource attribute deployment.environment.name, stamped at the edge from the key scope).
func traceInEnv(t jaegerTrace, env string) bool { return traceInEnvs(t, []string{env}) }

// traceInEnvs reports whether any span of the trace belongs to one of the
// environments of list (not empty).
func traceInEnvs(t jaegerTrace, list []string) bool {
	for _, p := range t.Processes {
		for _, tag := range p.Tags {
			if tag.Key == "deployment.environment.name" && slices.Contains(list, fmt.Sprint(tag.Value)) {
				return true
			}
		}
	}
	return false
}

// validTraceID: 16 or 32 hex characters (64- or 128-bit ids; anything in between is accepted as Jaeger does).
func validTraceID(id string) bool {
	if len(id) < 16 || len(id) > 32 {
		return false
	}
	for _, c := range id {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
			return false
		}
	}
	return true
}

// traceFreshFor is how young a trace may be and still be missing from the
// id lookup while search already lists it: search reads indexed fields that
// VictoriaTraces serves before the trace-by-id lookup finds every span, a
// gap measured at 12 to 30 s (issue #66, #94 item 7).
const traceFreshFor = 2 * time.Minute

// traceNotFound answers a missed id lookup. When the link carries the
// trace's start time (start_us, unix microseconds, from the search result)
// and it is younger than traceFreshFor, or carries none, the trace may still
// be being stored: 404 with pending=true, which the portal retries; only an
// older trace gets the retention message. The status stays 404 either way,
// so callers that only read the status see no change.
func traceNotFound(w http.ResponseWriter, r *http.Request, now time.Time) {
	if tracePending(r.URL.Query().Get("start_us"), now) {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "trace is still being stored: retry in a few seconds", "pending": true})
		return
	}
	writeError(w, http.StatusNotFound, "trace not found (it may be older than your retention)")
}

// tracePending: no start time, or one younger than traceFreshFor (a start
// in the future, from a skewed client clock, counts as young).
func tracePending(raw string, now time.Time) bool {
	if raw == "" {
		return true
	}
	us, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || us <= 0 {
		return false
	}
	return now.Sub(time.UnixMicro(us)) < traceFreshFor
}

// loadTrace fetches one trace with the platform's internal resource tags
// removed. Errors are answered on w; ok is false then.
func (s *Server) loadTrace(w http.ResponseWriter, r *http.Request, sess Session) (jaegerTrace, bool) {
	id := r.PathValue("id")
	if !validTraceID(id) {
		writeError(w, http.StatusBadRequest, "invalid trace id")
		return jaegerTrace{}, false
	}
	var body struct {
		Data []jaegerTrace `json:"data"`
	}
	if err := s.jaeger(r.Context(), sess.TenantID, "/traces/"+id, nil, &body); err != nil {
		var st *backendStatusError
		if errors.As(err, &st) && st.Code == http.StatusNotFound {
			traceNotFound(w, r, time.Now())
			return jaegerTrace{}, false
		}
		s.backendError(w, "traces", err)
		return jaegerTrace{}, false
	}
	if len(body.Data) == 0 {
		traceNotFound(w, r, time.Now())
		return jaegerTrace{}, false
	}
	t := body.Data[0]
	for k, p := range t.Processes {
		kept := p.Tags[:0]
		for _, tag := range p.Tags {
			if !internalTags[tag.Key] {
				kept = append(kept, tag)
			}
		}
		p.Tags = kept
		t.Processes[k] = p
	}
	return t, true
}

func (s *Server) traceGet(w http.ResponseWriter, r *http.Request, sess Session) {
	t, ok := s.loadTrace(w, r, sess)
	if !ok {
		return
	}
	// An environment-scoped MCP key sees a trace only when it touches its environment.
	if sess.MCPEnv != "" && !traceInEnv(t, sess.MCPEnv) {
		writeError(w, http.StatusNotFound, "trace not found (it may be older than your retention)")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"summary": summarize(t), "trace": t})
}

// searchWindow parses optional start/end unix seconds; both or neither.
func searchWindow(start, end string) (time.Time, time.Time, bool, error) {
	if start == "" && end == "" {
		return time.Time{}, time.Time{}, false, nil
	}
	a, err1 := strconv.ParseInt(start, 10, 64)
	b, err2 := strconv.ParseInt(end, 10, 64)
	if err1 != nil || err2 != nil || a <= 0 || b <= a {
		return time.Time{}, time.Time{}, false, fmt.Errorf("start and end must be unix seconds with start < end")
	}
	return time.Unix(a, 0), time.Unix(b, 0), true, nil
}
