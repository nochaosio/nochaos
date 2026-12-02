//go:build integration

package api

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

func schemaSignup(t *testing.T, base string) (*client, string, string) {
	t.Helper()
	c := newClient(t, base)
	name := "sc" + uniq()
	var out struct{ Tenant string }
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, &out); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	return c, out.Tenant, name
}

// flinkSQL returns a SQL text block of SchemaDriftJob.java (the statements
// the job's sinks run), with JDBC placeholders turned into pgx ones, so the
// test exercises the job's exact SQL against the migration.
func flinkSQL(t *testing.T, sink, name string) string {
	t.Helper()
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "flink-jobs", "src", "main", "java", "io", "nochaos", "oop", "stream", "schema", "SchemaDriftJob.java"))
	if err != nil {
		t.Skip("flink sources not available:", err)
	}
	s := string(src)
	i := strings.Index(s, "class "+sink)
	if i < 0 {
		t.Fatalf("no %s", sink)
	}
	m := regexp.MustCompile(`(?s)` + name + ` = """(.*?)""";`).FindStringSubmatch(s[i:])
	if m == nil {
		t.Fatalf("no %s.%s", sink, name)
	}
	n := 0
	return regexp.MustCompile(`\?`).ReplaceAllStringFunc(m[1], func(string) string { n++; return fmt.Sprintf("$%d", n) })
}

func insertChange(t *testing.T, st *store.Store, tenant, id, service, signal, kind string, at time.Time) {
	t.Helper()
	q := flinkSQL(t, "ChangeSink", "UPSERT")
	if _, err := st.DB.Exec(context.Background(), q, tenant, id, "prod", service, signal, "GET /items", kind,
		"http.status_code", "attribute", "http.response.status_code", "http.status_code", at); err != nil {
		t.Fatal(err)
	}
}

func TestSchemaChangesAckAndIsolation(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, aliceTenant, aliceName := schemaSignup(t, ts.URL)
	bob, bobTenant, _ := schemaSignup(t, ts.URL)
	now := time.Now()
	insertChange(t, st, aliceTenant, "00000000000000a1", "checkout", "traces", "semconv_rename", now.Add(-5*time.Minute))
	insertChange(t, st, aliceTenant, "00000000000000a2", "checkout", "traces", "deprecated_attribute", now.Add(-4*time.Minute))
	insertChange(t, st, aliceTenant, "00000000000000a3", "cart", "metrics", "cardinality_jump", now.Add(-3*time.Minute))
	insertChange(t, st, aliceTenant, "00000000000000a4", "cart", "metrics", "attribute_added", now.Add(-48*time.Hour))
	insertChange(t, st, bobTenant, "00000000000000b1", "payment", "logs", "attribute_removed", now.Add(-time.Minute))

	var res schemaChangesResponse
	if code := alice.do("GET", "/api/schema/changes?range=1h", nil, &res); code != 200 {
		t.Fatalf("list: %d", code)
	}
	if len(res.Changes) != 3 || res.Changes[0].ID != "00000000000000a3" || res.Summary.Open != 3 || res.Summary.ByKind["semconv_rename"].Open != 1 {
		t.Fatalf("list: %+v", res)
	}
	if strings.Join(res.Services, ",") != "cart,checkout" {
		t.Fatalf("services: %v", res.Services)
	}
	if code := alice.do("GET", "/api/schema/changes?range=1h&service=checkout&kind=semconv_rename", nil, &res); code != 200 || len(res.Changes) != 1 || res.Summary.Total != 2 {
		t.Fatalf("filtered: %d %+v", code, res)
	}
	if code := alice.do("GET", "/api/schema/changes?range=1h&kind=bogus", nil, nil); code != 400 {
		t.Fatalf("bad kind: %d", code)
	}

	// Acknowledge: records who and when, idempotently.
	var acked SchemaChange
	if code := alice.do("POST", "/api/schema/changes/00000000000000a1/ack", nil, &acked); code != 200 || acked.AckedBy == nil || *acked.AckedBy != aliceName || acked.AckedAt == nil {
		t.Fatalf("ack: %d %+v", code, acked)
	}
	var again SchemaChange
	if code := alice.do("POST", "/api/schema/changes/00000000000000a1/ack", nil, &again); code != 200 || !again.AckedAt.Equal(*acked.AckedAt) {
		t.Fatalf("ack again: %d %+v", code, again)
	}
	// A replay of the job rewrites the row but keeps the acknowledgement.
	insertChange(t, st, aliceTenant, "00000000000000a1", "checkout", "traces", "semconv_rename", now.Add(-5*time.Minute))
	if code := alice.do("GET", "/api/schema/changes?range=1h&status=acked", nil, &res); code != 200 || len(res.Changes) != 1 || res.Changes[0].AckedBy == nil {
		t.Fatalf("acked after replay: %d %+v", code, res)
	}
	if code := alice.do("GET", "/api/schema/changes?range=1h&status=open", nil, &res); code != 200 || len(res.Changes) != 2 || res.Summary.Acked != 1 {
		t.Fatalf("open: %d %+v", code, res)
	}

	// Another tenant sees nothing of it and cannot acknowledge it.
	if code := bob.do("GET", "/api/schema/changes?range=1h", nil, &res); code != 200 || len(res.Changes) != 1 || res.Changes[0].ID != "00000000000000b1" {
		t.Fatalf("bob list: %d %+v", code, res)
	}
	for _, id := range []string{"00000000000000a2", "ffffffffffffffff", "not-an-id"} {
		if code := bob.do("POST", "/api/schema/changes/"+id+"/ack", nil, nil); code != 404 {
			t.Fatalf("bob ack %s: %d", id, code)
		}
	}
}

func TestSchemaAttributesCurrentSchema(t *testing.T) {
	_, ts, st, _ := setupIntegration(t)
	alice, tenant, _ := schemaSignup(t, ts.URL)
	bob, _, _ := schemaSignup(t, ts.URL)
	ctx := context.Background()
	up := flinkSQL(t, "AttributeSink", "UPSERT")
	prune := flinkSQL(t, "AttributeSink", "PRUNE")
	now := time.Now().UTC().Truncate(time.Second)
	write := func(subject string, attrs map[string]string) {
		keep := []string{}
		for key, typ := range attrs {
			scope, name, _ := strings.Cut(key, "/")
			if _, err := st.DB.Exec(ctx, up, tenant, "prod", "checkout", "traces", subject, scope, name, typ, int64(12), now.Add(-time.Hour), now); err != nil {
				t.Fatal(err)
			}
			keep = append(keep, key)
		}
		if _, err := st.DB.Exec(ctx, prune, tenant, "prod", "checkout", "traces", subject, keep); err != nil {
			t.Fatal(err)
		}
	}
	write("GET /items", map[string]string{"attribute/http.route": "string", "attribute/http.response.status_code": "int", "resource/service.name": "string"})
	write("GET /cart", map[string]string{"attribute/http.route": "string"})
	// The job relearned GET /items: the stable status code left, its deprecated name arrived.
	write("GET /items", map[string]string{"attribute/http.route": "string", "attribute/http.status_code": "int", "resource/service.name": "string"})

	var res schemaAttributesResponse
	if code := alice.do("GET", "/api/schema/attributes", nil, &res); code != 200 || len(res.Services) != 1 || res.Services[0].Subjects != 2 || len(res.Subjects) != 0 {
		t.Fatalf("services: %d %+v", code, res)
	}
	if code := alice.do("GET", "/api/schema/attributes?service=checkout&signal=traces", nil, &res); code != 200 || len(res.Subjects) != 2 {
		t.Fatalf("subjects: %d %+v", code, res)
	}
	items := res.Subjects[1]
	if items.Subject != "GET /items" || len(items.Attributes) != 3 || items.Deprecated != 1 {
		t.Fatalf("GET /items: %+v", items)
	}
	if a := items.Attributes[1]; a.Attribute != "http.status_code" || a.Semconv.Replacement != "http.response.status_code" || a.Cardinality != 12 {
		t.Fatalf("hint: %+v", a)
	}
	if code := bob.do("GET", "/api/schema/attributes?service=checkout", nil, &res); code != 200 || len(res.Subjects) != 0 || len(res.Services) != 0 {
		t.Fatalf("bob sees alice's schema: %+v", res)
	}
}
