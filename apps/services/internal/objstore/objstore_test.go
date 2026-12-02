package objstore

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestKeys(t *testing.T) {
	at := time.Date(2026, 7, 21, 23, 59, 0, 0, time.UTC)
	key := ChunkKey("abcdefgh", "0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e", at, 7)
	if key != "tenants/abcdefgh/2026/07/21/0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e/chunks/000007.json.gz" {
		t.Fatal(key)
	}
	// A local time maps to the UTC day of the start, not the ingest day.
	local := time.FixedZone("BRT", -3*3600)
	if DayPrefix("abcdefgh", time.Date(2026, 7, 21, 22, 0, 0, 0, local)) != "tenants/abcdefgh/2026/07/22/" {
		t.Fatal("day prefix must use UTC")
	}
	if err := ValidateKeyParts("abcdefgh", "../etc"); err == nil {
		t.Fatal("a session id must not escape its prefix")
	}
	if err := ValidateKeyParts("T-abcdefgh", "0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e"); err == nil {
		t.Fatal("tenant ids are lowercase alphanumerics")
	}
	if err := ValidateKeyParts("abcdefgh", "0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e"); err != nil {
		t.Fatal(err)
	}
}

func TestMemoryRoundTrip(t *testing.T) {
	m := NewMemory()
	ctx := context.Background()
	events := []byte(`[{"type":2,"timestamp":1}]`)
	size, err := m.PutChunk(ctx, "tenants/a/2026/01/01/s/chunks/000001.json.gz", events, ChunkMeta{})
	if err != nil || size <= 0 {
		t.Fatal(err, size)
	}
	r, err := m.OpenChunk(ctx, "tenants/a/2026/01/01/s/chunks/000001.json.gz")
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(r)
	r.Close()
	if string(got) != string(events) {
		t.Fatalf("round trip: %s", got)
	}
	raw, n, err := m.OpenChunkRaw(ctx, "tenants/a/2026/01/01/s/chunks/000001.json.gz")
	if err != nil || n != size {
		t.Fatal(err, n)
	}
	raw.Close()
	if _, err := m.OpenChunk(ctx, "missing"); !IsNotFound(err) {
		t.Fatalf("missing must be ErrNotFound: %v", err)
	}
	if _, err := m.DeletePrefix(ctx, ""); err == nil {
		t.Fatal("empty prefix delete must be refused")
	}
	if n, _ := m.DeletePrefix(ctx, "tenants/a/2026/01/01/"); n != 1 || len(m.Keys()) != 0 {
		t.Fatal("prefix delete")
	}
}

func TestS3DeletionVersionsAndListingFailure(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(fmt.Sprint(fail), func(t *testing.T) {
			deleted := false
			ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/xml")
				switch {
				case r.URL.Query().Has("versioning"):
					fmt.Fprint(w, `<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>`)
				case r.Method == "GET" && r.URL.Query().Has("versions"):
					if fail {
						w.WriteHeader(403)
						fmt.Fprint(w, `<Error><Code>AccessDenied</Code></Error>`)
						return
					}
					if r.URL.Query().Get("prefix") != "tenants/abcdefgh/" {
						t.Error("wrong prefix")
					}
					fmt.Fprint(w, `<ListVersionsResult><Name>replays</Name><IsTruncated>false</IsTruncated><Version><Key>tenants/abcdefgh/object</Key><VersionId>old-version</VersionId><IsLatest>true</IsLatest><LastModified>2026-01-01T00:00:00Z</LastModified><Size>2</Size></Version></ListVersionsResult>`)
				case r.Method == "DELETE":
					if r.URL.Query().Get("versionId") != "old-version" {
						t.Error("version not erased")
					}
					deleted = true
					w.WriteHeader(204)
				default:
					t.Error("unexpected request", r.URL.String())
					w.WriteHeader(400)
				}
			}))
			defer ts.Close()
			client, err := New(context.Background(), Config{Endpoint: strings.TrimPrefix(ts.URL, "http://"), Bucket: "replays", Region: "us-east-1"})
			if err != nil {
				t.Fatal(err)
			}
			n, err := client.DeletePrefix(context.Background(), "tenants/abcdefgh/")
			if fail {
				if err == nil || deleted {
					t.Fatal("listing error hidden", err)
				}
			} else if err != nil || n != 1 || !deleted {
				t.Fatal(n, err, deleted)
			}
		})
	}
}
