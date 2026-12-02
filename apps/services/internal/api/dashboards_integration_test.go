//go:build integration

package api

import (
	"testing"
)

func TestDashboardsCRUD(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c := newClient(t, ts.URL)
	name := uniq()
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	body := map[string]any{"title": "Checkout", "tags": []string{"Team"}, "panels": []map[string]any{
		{"title": "Errors", "source": "logs", "query": "count() FROM logs WHERE level = 'error' TIMESERIES"},
		{"title": "Revenue", "source": "events", "query": "sum(amount) FROM events", "viz": "number"},
	}}
	var d Dashboard
	if code := c.do("POST", "/api/dashboards", body, &d); code != 201 || d.ID == "" || len(d.Panels) != 2 || d.Tags[0] != "team" {
		t.Fatalf("create: %d %+v", code, d)
	}
	if code := c.do("POST", "/api/dashboards", body, nil); code != 409 {
		t.Fatalf("duplicate title: %d", code)
	}
	bad := map[string]any{"title": "Bad", "panels": []map[string]any{{"source": "logs", "query": "count() FROM nowhere"}}}
	if code := c.do("POST", "/api/dashboards", bad, nil); code != 400 {
		t.Fatalf("invalid query saved: %d", code)
	}
	var list []map[string]any
	if code := c.do("GET", "/api/dashboards?q=TEAM", nil, &list); code != 200 || len(list) != 1 || list[0]["panels"] != float64(2) {
		t.Fatalf("list by tag: %d %v", code, list)
	}
	if c.do("GET", "/api/dashboards?q=nothing-matches", nil, &list); len(list) != 0 {
		t.Fatalf("search: %v", list)
	}
	body["title"] = "Checkout v2"
	body["panels"] = body["panels"].([]map[string]any)[:1]
	if code := c.do("PUT", "/api/dashboards/"+d.ID, body, &d); code != 200 || d.Title != "Checkout v2" || len(d.Panels) != 1 {
		t.Fatalf("update: %d %+v", code, d)
	}
	other := newClient(t, ts.URL)
	n2 := uniq()
	other.do("POST", "/api/auth/signup", map[string]string{"email": n2 + "@example.com", "username": n2, "password": "a-long-password"}, nil)
	if code := other.do("GET", "/api/dashboards/"+d.ID, nil, nil); code != 404 {
		t.Fatalf("another account read the dashboard: %d", code)
	}
	if code := other.do("DELETE", "/api/dashboards/"+d.ID, nil, nil); code != 404 {
		t.Fatalf("another account deleted the dashboard: %d", code)
	}
	if code := c.do("DELETE", "/api/dashboards/"+d.ID, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code := c.do("POST", "/api/query/oql", map[string]string{"query": "count( FROM logs"}, nil); code != 400 {
		t.Fatalf("bad query: %d", code)
	}
}

func TestDashboardsVersionsStarsLayout(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c := newClient(t, ts.URL)
	name := uniq()
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	// An old client: widths only. The API stores packed layouts.
	old := map[string]any{"title": "Grid v1", "panels": []map[string]any{
		{"title": "A", "source": "metrics", "query": "up", "viz": "number", "width": 3},
		{"title": "B", "source": "metrics", "query": "up", "viz": "line", "width": 2},
	}}
	var d Dashboard
	if code := c.do("POST", "/api/dashboards", old, &d); code != 201 || d.Version != 1 || d.Starred {
		t.Fatalf("create: %d %+v", code, d)
	}
	if l := d.Panels[1].Layout; l == nil || *l != (PanelLayout{0, 4, 24, 8}) || d.Panels[0].Layout.H != 4 {
		t.Fatalf("packed layouts: %+v %+v", d.Panels[0].Layout, l)
	}
	// A new client: rows, settings, layout, queries and formula.
	next := map[string]any{"title": "Grid v2", "rows": []map[string]any{{"id": "r1", "title": "Traffic"}},
		"settings": map[string]any{"crosshair": "tooltip", "refresh": "1m"},
		"panels": []map[string]any{{"title": "Ratio", "source": "metrics", "viz": "number", "row": "r1",
			"layout":  map[string]int{"x": 0, "y": 0, "w": 6, "h": 4},
			"queries": []map[string]any{{"ref": "A", "query": "sum(up)", "hidden": true}, {"ref": "B", "query": "count(up)"}}, "formula": "A / B",
			"options": map[string]any{"reducer": "last", "sparkline": true}}}}
	if code := c.do("PUT", "/api/dashboards/"+d.ID, next, &d); code != 200 || d.Version != 2 || d.Settings == nil || len(d.Rows) != 1 ||
		d.Panels[0].Query != "sum(up)" || d.Panels[0].Width != 3 || d.Panels[0].Row != "r1" {
		t.Fatalf("update: %d %+v", code, d)
	}
	next["title"] = "Grid v3"
	if code := c.do("PUT", "/api/dashboards/"+d.ID, next, &d); code != 200 || d.Version != 3 {
		t.Fatalf("update 2: %d %+v", code, d)
	}
	var versions []map[string]any
	if code := c.do("GET", "/api/dashboards/"+d.ID+"/versions", nil, &versions); code != 200 || len(versions) != 3 ||
		versions[0]["version"] != float64(3) || versions[0]["current"] != true || versions[2]["title"] != "Grid v1" || versions[2]["created_by"] != name {
		t.Fatalf("versions: %d %v", code, versions)
	}
	var v1 Dashboard
	if code := c.do("GET", "/api/dashboards/"+d.ID+"/versions/1", nil, &v1); code != 200 || v1.Title != "Grid v1" || len(v1.Panels) != 2 || v1.Rows != nil {
		t.Fatalf("version 1: %d %+v", code, v1)
	}
	if code := c.do("GET", "/api/dashboards/"+d.ID+"/versions/99", nil, nil); code != 404 {
		t.Fatalf("missing version: %d", code)
	}
	var restored Dashboard
	if code := c.do("POST", "/api/dashboards/"+d.ID+"/versions/1/restore", nil, &restored); code != 200 || restored.Title != "Grid v1" || restored.Version != 4 || restored.Rows != nil {
		t.Fatalf("restore: %d %+v", code, restored)
	}
	if c.do("GET", "/api/dashboards/"+d.ID+"/versions", nil, &versions); len(versions) != 4 {
		t.Fatalf("restore is a new version: %v", versions)
	}
	// Stars are personal and per account.
	if code := c.do("PUT", "/api/dashboards/"+d.ID+"/star", nil, nil); code != 204 {
		t.Fatalf("star: %d", code)
	}
	if code := c.do("PUT", "/api/dashboards/"+d.ID+"/star", nil, nil); code != 204 {
		t.Fatalf("star twice: %d", code)
	}
	var list []map[string]any
	if c.do("GET", "/api/dashboards", nil, &list); len(list) != 1 || list[0]["starred"] != true || list[0]["thumb"] == nil {
		t.Fatalf("list: %v", list)
	}
	if c.do("GET", "/api/dashboards/"+d.ID, nil, &d); !d.Starred {
		t.Fatal("get: not starred")
	}
	other := newClient(t, ts.URL)
	n2 := uniq()
	other.do("POST", "/api/auth/signup", map[string]string{"email": n2 + "@example.com", "username": n2, "password": "a-long-password"}, nil)
	for _, req := range [][2]string{{"PUT", "/star"}, {"GET", "/versions"}, {"GET", "/versions/1"}, {"POST", "/versions/1/restore"}} {
		if code := other.do(req[0], "/api/dashboards/"+d.ID+req[1], nil, nil); code != 404 {
			t.Fatalf("another account %s %s: %d", req[0], req[1], code)
		}
	}
	if code := c.do("DELETE", "/api/dashboards/"+d.ID+"/star", nil, nil); code != 204 {
		t.Fatalf("unstar: %d", code)
	}
	if c.do("GET", "/api/dashboards", nil, &list); list[0]["starred"] != false {
		t.Fatalf("unstarred: %v", list)
	}
	// An absolute window is checked before the query runs.
	if code := c.do("POST", "/api/query/oql", map[string]any{"query": "count() FROM logs", "from": 2000, "to": 1000}, nil); code != 400 {
		t.Fatalf("to before from: %d", code)
	}
	if code := c.do("DELETE", "/api/dashboards/"+d.ID, nil, nil); code != 204 {
		t.Fatalf("delete with history and stars: %d", code)
	}
}
