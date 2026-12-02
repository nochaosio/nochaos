package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

func TestParseChangeFilters(t *testing.T) {
	f, err := parseChangeFilters(url.Values{})
	if err != nil || f.Status != "all" || f.Limit != schemaDefaultLimit {
		t.Fatalf("defaults: %+v %v", f, err)
	}
	f, err = parseChangeFilters(url.Values{"signal": {"metrics"}, "kind": {"semconv_rename"}, "status": {"open"}, "limit": {"5000"}, "service": {"cart"}})
	if err != nil || f.Signal != "metrics" || f.Kind != "semconv_rename" || f.Status != "open" || f.Limit != schemaMaxLimit || f.Service != "cart" {
		t.Fatalf("valid: %+v %v", f, err)
	}
	for _, bad := range []url.Values{
		{"signal": {"events"}},
		{"kind": {"drop table"}},
		{"status": {"closed"}},
		{"limit": {"0"}},
		{"limit": {"abc"}},
		{"service": {strings.Repeat("s", 300)}},
		{"env": {strings.Repeat("e", 300)}},
	} {
		if _, err := parseChangeFilters(bad); err == nil {
			t.Errorf("accepted %v", bad)
		}
	}
}

func TestSemconvOf(t *testing.T) {
	cases := map[string]semconvHint{
		"http.status_code":          {Status: "deprecated", Replacement: "http.response.status_code"},
		"http.response.status_code": {Status: "stable"},
		"db.system":                 {Status: "deprecated", Replacement: "db.system.name"},
		"service.name":              {Status: "stable"},
		"server.address":            {Status: "stable"},
		"exception.escaped":         {Status: "deprecated"},
		"cart.items":                {},
	}
	for name, want := range cases {
		if got := semconvOf(name); got != want {
			t.Errorf("%s: %+v, want %+v", name, got, want)
		}
	}
}

// The Go copy of the renames must stay identical to the Flink job's
// Semconv.RENAMES, which decides what the job reports as a rename.
func TestSemconvRenamesMatchFlink(t *testing.T) {
	path := filepath.Join("..", "..", "..", "flink-jobs", "src", "main", "java", "io", "nochaos", "oop", "stream", "common", "Semconv.java")
	src, err := os.ReadFile(path)
	if err != nil {
		t.Skip("flink sources not available:", err)
	}
	consts := map[string]string{}
	for _, m := range regexp.MustCompile(`static final String (\w+) = "([^"]+)";`).FindAllStringSubmatch(string(src), -1) {
		consts[m[1]] = m[2]
	}
	java := map[string]string{}
	for _, m := range regexp.MustCompile(`Map\.entry\("([^"]+)",\s*(?:"([^"]+)"|(\w+))\)`).FindAllStringSubmatch(string(src), -1) {
		v := m[2]
		if v == "" {
			v = consts[m[3]]
		}
		if v == "" {
			t.Fatalf("cannot resolve %s", m[0])
		}
		java[m[1]] = v
	}
	if len(java) == 0 {
		t.Fatal("no Map.entry found in Semconv.java")
	}
	for k, v := range java {
		if semconvRenames[k] != v {
			t.Errorf("%s: java %q, go %q", k, v, semconvRenames[k])
		}
	}
	for k := range semconvRenames {
		if _, ok := java[k]; !ok {
			t.Errorf("%s is only in the Go copy", k)
		}
	}
}

func TestGroupSubjects(t *testing.T) {
	t0 := time.Date(2026, 10, 9, 12, 0, 0, 0, time.UTC)
	row := func(signal, subject, scope, attr string, last time.Time) schemaRow {
		return schemaRow{Environment: "prod", Service: "cart", Signal: signal, Subject: subject,
			Attr: SchemaAttribute{Scope: scope, Attribute: attr, ValueType: "string", LastSeen: last}}
	}
	got := groupSubjects([]schemaRow{
		row("logs", "app", "attribute", "thread", t0),
		row("traces", "GET /cart", "resource", "service.name", t0),
		row("traces", "GET /cart", "attribute", "http.status_code", t0.Add(time.Minute)),
		row("traces", "GET /cart", "attribute", "http.route", t0),
		row("metrics", "http.server.request.duration", "attribute", "http.route", t0),
	})
	if len(got) != 3 || got[0].Signal != "traces" || got[1].Signal != "metrics" || got[2].Signal != "logs" {
		t.Fatalf("order: %+v", got)
	}
	tr := got[0]
	if tr.Deprecated != 1 || !tr.LastSeen.Equal(t0.Add(time.Minute)) || len(tr.Attributes) != 3 {
		t.Fatalf("subject: %+v", tr)
	}
	names := []string{tr.Attributes[0].Attribute, tr.Attributes[1].Attribute, tr.Attributes[2].Attribute}
	if strings.Join(names, ",") != "http.route,http.status_code,service.name" {
		t.Fatalf("attribute order: %v", names)
	}
	if tr.Attributes[1].Semconv.Replacement != "http.response.status_code" || tr.Attributes[0].Semconv.Status != "stable" {
		t.Fatalf("hints: %+v", tr.Attributes)
	}
	if len(groupSubjects(nil)) != 0 || groupSubjects(nil) == nil {
		t.Fatal("empty input must give an empty, non-nil list")
	}
}

// Invalid input is answered before any database access.
func TestSchemaHandlersRejectBadInput(t *testing.T) {
	s := &Server{m: metrics.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	sess := Session{TenantID: "abcdefgh", Username: "alice", Role: "member"}
	cases := []struct {
		name string
		fn   func(http.ResponseWriter, *http.Request, Session)
		req  *http.Request
		want int
	}{
		{"bad kind", s.schemaChanges, httptest.NewRequest("GET", "/api/schema/changes?kind=nope", nil), 400},
		{"bad status", s.schemaChanges, httptest.NewRequest("GET", "/api/schema/changes?status=x", nil), 400},
		{"bad signal", s.schemaAttributes, httptest.NewRequest("GET", "/api/schema/attributes?signal=events", nil), 400},
		{"long subject", s.schemaAttributes, httptest.NewRequest("GET", "/api/schema/attributes?subject="+strings.Repeat("x", 300), nil), 400},
	}
	for _, c := range cases {
		w := httptest.NewRecorder()
		c.fn(w, c.req, sess)
		if w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
	}
	for _, id := range []string{"", "abc", "0123456789ABCDEF", "0123456789abcdef0", "../../etc/passwd"} {
		req := httptest.NewRequest("POST", "/api/schema/changes/x/ack", nil)
		req.SetPathValue("id", id)
		w := httptest.NewRecorder()
		s.schemaAck(w, req, sess)
		if w.Code != 404 {
			t.Errorf("ack %q: %d", id, w.Code)
		}
	}
}

func TestSchemaRoutesNeedMemberToWrite(t *testing.T) {
	if got := requiredRole("POST", "/api/schema/changes/0123456789abcdef/ack"); got != "member" {
		t.Fatalf("ack role: %s", got)
	}
	if got := requiredRole("GET", "/api/schema/changes"); got != "viewer" {
		t.Fatalf("read role: %s", got)
	}
}
