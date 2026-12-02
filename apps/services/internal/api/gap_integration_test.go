//go:build integration

package api

import (
	"testing"
)

// signedUp is a client of a new account.
func signedUp(t *testing.T, url string) *client {
	t.Helper()
	c := newClient(t, url)
	name := uniq()
	if code := c.do("POST", "/api/auth/signup", map[string]string{"email": name + "@example.com", "username": name, "password": "a-long-password"}, nil); code != 201 {
		t.Fatalf("signup: %d", code)
	}
	return c
}

func TestTemplatesImportExportAndVariables(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c := signedUp(t, ts.URL)
	var gallery []map[string]any
	if code := c.do("GET", "/api/dashboard-tools/templates", nil, &gallery); code != 200 || len(gallery) != len(dashboardTemplates()) {
		t.Fatalf("gallery: %d %d", code, len(gallery))
	}
	var d Dashboard
	if code := c.do("POST", "/api/dashboard-tools/templates/business/install", map[string]string{}, &d); code != 201 || len(d.Variables) != 1 || d.Variables[0].Name != "country" {
		t.Fatalf("install: %d %+v", code, d)
	}
	if code := c.do("POST", "/api/dashboard-tools/templates/business/install", map[string]string{}, nil); code != 409 {
		t.Fatalf("second install with the same title: %d", code)
	}
	if code := c.do("POST", "/api/dashboard-tools/templates/nope/install", map[string]string{}, nil); code != 404 {
		t.Fatalf("unknown template: %d", code)
	}
	var exported map[string]any
	if code := c.do("GET", "/api/dashboard-tools/export/"+d.ID, nil, &exported); code != 200 || exported["nochaos_dashboard"] != float64(1) {
		t.Fatalf("export: %d %v", code, exported)
	}
	exported["title"] = "Imported copy"
	var imp Dashboard
	if code := c.do("POST", "/api/dashboard-tools/import", exported, &imp); code != 201 || imp.Title != "Imported copy" || len(imp.Panels) != len(d.Panels) || len(imp.Variables) != 1 {
		t.Fatalf("import: %d %+v", code, imp)
	}
	if code := c.do("POST", "/api/dashboard-tools/import", map[string]any{"dashboard": map[string]any{"title": "x"}}, nil); code != 400 {
		t.Fatalf("import without version: %d", code)
	}
	// Variables survive an update and come back on read.
	imp.Variables = append(imp.Variables, Variable{Name: "src", Kind: "custom", Values: []string{"web", "api"}})
	var upd Dashboard
	if code := c.do("PUT", "/api/dashboards/"+imp.ID, imp, &upd); code != 200 || len(upd.Variables) != 2 {
		t.Fatalf("update variables: %d %+v", code, upd.Variables)
	}
	other := signedUp(t, ts.URL)
	if code := other.do("GET", "/api/dashboard-tools/export/"+d.ID, nil, nil); code != 404 {
		t.Fatalf("another account exported: %d", code)
	}
}

func TestIncidentsLifecycle(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c := signedUp(t, ts.URL)
	var got struct {
		Incident Incident         `json:"incident"`
		Timeline []map[string]any `json:"timeline"`
	}
	if code := c.do("POST", "/api/incidents", map[string]any{"title": "Checkout errors", "severity": "sev2", "services": []string{"checkout"}}, &got); code != 201 || got.Incident.Number != 1 || len(got.Timeline) != 1 {
		t.Fatalf("create: %d %+v", code, got)
	}
	id := got.Incident.ID
	var second struct {
		Incident Incident `json:"incident"`
	}
	c.do("POST", "/api/incidents", map[string]any{"title": "Second"}, &second)
	if second.Incident.Number != 2 || second.Incident.Severity != "sev3" {
		t.Fatalf("numbering: %+v", second.Incident)
	}
	if code := c.do("POST", "/api/incidents/"+id+"/notes", map[string]string{"body": "Rolled back v2.3"}, &got); code != 200 || len(got.Timeline) != 2 {
		t.Fatalf("note: %d %+v", code, got.Timeline)
	}
	if code := c.do("PUT", "/api/incidents/"+id, map[string]any{"status": "resolved", "commander": "ana"}, &got); code != 200 || got.Incident.ResolvedAt == nil || len(got.Timeline) != 4 {
		t.Fatalf("resolve: %d %+v", code, got)
	}
	var list struct {
		Incidents []Incident `json:"incidents"`
		Open      int        `json:"open"`
		Resolved  int        `json:"resolved_30d"`
		MTTR      *float64   `json:"mttr_seconds_30d"`
	}
	if code := c.do("GET", "/api/incidents?status=open", nil, &list); code != 200 || len(list.Incidents) != 1 || list.Open != 1 || list.Resolved != 1 || list.MTTR == nil {
		t.Fatalf("list: %d %+v", code, list)
	}
	if code := c.do("PUT", "/api/incidents/"+id, map[string]any{"severity": "p0"}, nil); code != 400 {
		t.Fatalf("bad severity: %d", code)
	}
	other := signedUp(t, ts.URL)
	if code := other.do("GET", "/api/incidents/"+id, nil, nil); code != 404 {
		t.Fatalf("another account read it: %d", code)
	}
	if code := other.do("POST", "/api/incidents/"+id+"/notes", map[string]string{"body": "x"}, nil); code != 404 {
		t.Fatalf("another account wrote a note: %d", code)
	}
	if code := c.do("DELETE", "/api/incidents/"+id, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
}

func TestCatalogAndNotebooks(t *testing.T) {
	_, ts, _, _ := setupIntegration(t)
	c := signedUp(t, ts.URL)
	var e map[string]any
	entry := map[string]any{"team": "payments", "tier": "tier1", "runbook_url": "https://wiki.example.com/checkout", "description": "Takes the money"}
	if code := c.do("PUT", "/api/catalog/checkout", entry, &e); code != 200 || e["score"] == float64(0) {
		t.Fatalf("put: %d %v", code, e)
	}
	var list struct {
		Services []map[string]any `json:"services"`
		Teams    map[string]int   `json:"teams"`
	}
	if code := c.do("GET", "/api/catalog", nil, &list); code != 200 || len(list.Services) != 1 || list.Teams["payments"] != 1 {
		t.Fatalf("list: %d %+v", code, list)
	}
	if code := c.do("PUT", "/api/catalog/checkout", map[string]any{"repo_url": "ftp://x"}, nil); code != 400 {
		t.Fatalf("bad url: %d", code)
	}
	if code := c.do("DELETE", "/api/catalog/checkout", nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code := c.do("GET", "/api/catalog/checkout", nil, nil); code != 404 {
		t.Fatalf("gone: %d", code)
	}

	var n Notebook
	nb := map[string]any{"title": "Outage review", "range": "6h", "cells": []map[string]any{
		{"kind": "markdown", "text": "## Timeline"}, {"kind": "query", "source": "logs", "query": "count() FROM logs BY level TIMESERIES"}}}
	if code := c.do("POST", "/api/notebooks", nb, &n); code != 201 || len(n.Cells) != 2 || n.Range != "6h" {
		t.Fatalf("create: %d %+v", code, n)
	}
	var nl []map[string]any
	if code := c.do("GET", "/api/notebooks?q=outage", nil, &nl); code != 200 || len(nl) != 1 || nl[0]["queries"] != float64(1) {
		t.Fatalf("list: %d %v", code, nl)
	}
	nb["cells"] = []map[string]any{{"kind": "query", "source": "events", "query": "nonsense"}}
	if code := c.do("PUT", "/api/notebooks/"+n.ID, nb, nil); code != 400 {
		t.Fatalf("bad cell saved: %d", code)
	}
	other := signedUp(t, ts.URL)
	if code := other.do("GET", "/api/notebooks/"+n.ID, nil, nil); code != 404 {
		t.Fatalf("another account read it: %d", code)
	}
	if code := c.do("DELETE", "/api/notebooks/"+n.ID, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
}
