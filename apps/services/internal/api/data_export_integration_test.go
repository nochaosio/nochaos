//go:build integration

package api

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/dataexport"
)

// The "pro" test plan includes data export, "starter" does not.
func init() {
	q := testLimits.ByPlan["pro"]
	q.DataExport = true
	testLimits.ByPlan["pro"] = q
}

type fakeExportUploader struct {
	mu    sync.Mutex
	tests []dataexport.Destination
	err   error
}

func (f *fakeExportUploader) Put(context.Context, dataexport.Destination, string, []byte) error {
	return nil
}
func (f *fakeExportUploader) Test(_ context.Context, d dataexport.Destination) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.tests = append(f.tests, d)
	return f.err
}

func TestDataExportLifecycle(t *testing.T) {
	srv, ts, st, rdb := setupIntegration(t)
	ctx := context.Background()
	cipher, _ := dataexport.NewCipher(strings.Repeat("cd", 32), "")
	up := &fakeExportUploader{}
	srv.cfg.DataExportCipher, srv.cfg.DataExportUploader = cipher, up

	alice, aliceTenant := signupClient(t, ts.URL)
	bob, bobTenant := signupClient(t, ts.URL)

	body := map[string]any{"enabled": true, "endpoint": "https://s3.us-east-1.amazonaws.com", "region": "us-east-1",
		"bucket": "acme-telemetry", "prefix": "/nochaos/", "signals": []string{"logs", "spans"},
		"access_key_id": "AKIAEXAMPLE", "secret_key": "super-secret-value"}

	// The plan decides: starter has no data export.
	var view dataExportView
	if code := alice.do("GET", "/api/data-export", nil, &view); code != 200 || view.Allowed || view.Configured || !view.Available {
		t.Fatalf("starter view: %d %+v", code, view)
	}
	if code := alice.do("PUT", "/api/data-export", body, nil); code != 403 {
		t.Fatalf("starter plan must not configure data export: %d", code)
	}
	for _, tn := range []string{aliceTenant, bobTenant} {
		if _, err := st.DB.Exec(ctx, `UPDATE tenants SET plan_id='pro' WHERE id=$1`, tn); err != nil {
			t.Fatal(err)
		}
	}

	sub := rdb.Subscribe(ctx, dataexport.ChanChanged)
	defer sub.Close()
	if _, err := sub.Receive(ctx); err != nil {
		t.Fatal(err)
	}

	// Validation.
	bad := map[string]any{}
	for k, v := range body {
		bad[k] = v
	}
	bad["prefix"] = "a/../b"
	if code := alice.do("PUT", "/api/data-export", bad, nil); code != 400 {
		t.Fatalf("bad prefix: %d", code)
	}
	noSecret := map[string]any{}
	for k, v := range body {
		noSecret[k] = v
	}
	delete(noSecret, "secret_key")
	if code := alice.do("PUT", "/api/data-export", noSecret, nil); code != 400 {
		t.Fatalf("a new destination needs a secret: %d", code)
	}

	// Save: the secret is sealed and never returned.
	if code := alice.do("PUT", "/api/data-export", body, &view); code != 200 || !view.Configured || !view.SecretSet || view.Dest.Prefix != "nochaos" || len(view.Dest.Signals) != 2 {
		t.Fatalf("put: %d %+v", code, view)
	}
	select {
	case msg := <-sub.Channel():
		if msg.Payload != aliceTenant {
			t.Fatalf("change published for %q", msg.Payload)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("change not published")
	}
	var raw []byte
	if err := st.DB.QueryRow(ctx, `SELECT secret_sealed FROM data_exports WHERE tenant_id=$1`, aliceTenant).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "super-secret-value") {
		t.Fatal("secret stored in clear text")
	}
	var anyBody map[string]any
	alice.do("GET", "/api/data-export", nil, &anyBody)
	if strings.Contains(strings.ToLower(jsonString(anyBody)), "super-secret") {
		t.Fatal("secret returned by the API")
	}

	// Edit without the secret keeps it.
	noSecret["bucket"] = "acme-telemetry-2"
	if code := alice.do("PUT", "/api/data-export", noSecret, &view); code != 200 || view.Dest.Bucket != "acme-telemetry-2" {
		t.Fatalf("edit: %d %+v", code, view)
	}
	stv := dataexport.Store{DB: st.DB, Cipher: cipher}
	if d, err := stv.WithSecret(ctx, aliceTenant); err != nil || d.SecretKey != "super-secret-value" {
		t.Fatalf("secret not kept: %q %v", d.SecretKey, err)
	}

	// The test uses the stored secret when the form leaves it empty, and
	// reports the S3 error.
	var res struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	if code := alice.do("POST", "/api/data-export/test", noSecret, &res); code != 200 || !res.OK || up.tests[len(up.tests)-1].SecretKey != "super-secret-value" {
		t.Fatalf("test: %d %+v", code, res)
	}
	up.err = errors.New("AccessDenied: Access Denied")
	if alice.do("POST", "/api/data-export/test", noSecret, &res); res.OK || !strings.Contains(res.Error, "AccessDenied") {
		t.Fatalf("test failure: %+v", res)
	}

	// Isolation: bob sees nothing of alice's, and the data-export service
	// reads alice's destination with its secret.
	if code := bob.do("GET", "/api/data-export", nil, &view); code != 200 || view.Configured {
		t.Fatalf("bob sees alice's destination: %+v", view)
	}
	enabled, failed, err := stv.Enabled(ctx)
	if err != nil || len(failed) != 0 {
		t.Fatal(err, failed)
	}
	found := false
	for _, d := range enabled {
		if d.TenantID == aliceTenant {
			found = d.SecretKey == "super-secret-value" && d.Wants(dataexport.Logs) && !d.Wants(dataexport.Events)
		}
	}
	if !found {
		t.Fatal("enabled destination not loaded for the exporter")
	}

	// Status written by the exporter shows in the portal.
	if err := stv.Record(ctx, aliceTenant, dataexport.Result{Bytes: 1234, Objects: 2, At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	alice.do("GET", "/api/data-export", nil, &view)
	if view.Status == nil || view.Status.ExportedBytes != 1234 || view.Status.LastSuccessAt == nil {
		t.Fatalf("status: %+v", view.Status)
	}

	// Delete, audited.
	if code := alice.do("DELETE", "/api/data-export", nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code := alice.do("DELETE", "/api/data-export", nil, nil); code != 404 {
		t.Fatalf("delete again: %d", code)
	}
	var n int
	if err := st.DB.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND action LIKE 'data_export.%'`, aliceTenant).Scan(&n); err != nil || n < 3 {
		t.Fatalf("audit events: %d %v", n, err)
	}
}

func jsonString(v any) string { b, _ := json.Marshal(v); return string(b) }
