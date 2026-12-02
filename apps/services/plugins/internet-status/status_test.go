package internetstatus

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
	"unicode/utf16"
)

func serve(t *testing.T, body string, code int) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(code)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(s.Close)
	return s
}

func check(t *testing.T, kind, body string, code int) Result {
	s := serve(t, body, code)
	return Check(context.Background(), s.Client(), Provider{ID: "x", Name: "X", Page: "https://status.example", Kind: kind, Feed: s.URL}, time.Now())
}

func TestStatuspage(t *testing.T) {
	r := check(t, KindStatuspage, `{"status":{"indicator":"major","description":"Partial System Outage"},
		"incidents":[{"name":"API errors","impact":"major","shortlink":"https://stspg.io/x","started_at":"2026-11-24T10:00:00Z","status":"investigating"},
		{"name":"old","impact":"minor","status":"resolved"}]}`, 200)
	if r.Status != Partial || len(r.Incidents) != 1 || r.Incidents[0].Title != "API errors" || r.Summary != "Partial System Outage" {
		t.Fatalf("%+v", r)
	}
	if ok := check(t, KindStatuspage, `{"status":{"indicator":"none","description":"All Systems Operational"},"incidents":[]}`, 200); ok.Status != Operational {
		t.Fatalf("%+v", ok)
	}
}

// A feed that fails is unknown, never operational: an outage of the status
// page must not read as all good.
func TestFeedErrorsAreUnknown(t *testing.T) {
	if r := check(t, KindStatuspage, `nope`, 503); r.Status != Unknown || r.Error == "" {
		t.Fatalf("503: %+v", r)
	}
	if r := check(t, KindStatuspage, `{"status":{"indicator":"weird"}}`, 200); r.Status != Unknown {
		t.Fatalf("unknown indicator: %+v", r)
	}
	if r := check(t, KindGitLab, `{}`, 200); r.Status != Unknown {
		t.Fatalf("gitlab without code: %+v", r)
	}
}

func TestAWSUTF16(t *testing.T) {
	js := `[{"date":"1772369485","status":"3","service_name":"Multiple services","region_name":"UAE","summary":"Region Availability"}]`
	u := utf16.Encode([]rune(js))
	b := []byte{0xff, 0xfe}
	for _, c := range u {
		b = append(b, byte(c), byte(c>>8))
	}
	r := check(t, KindAWS, string(b), 200)
	if r.Status != Partial || len(r.Incidents) != 1 || r.Summary != "1 current event" {
		t.Fatalf("%+v", r)
	}
	if ok := check(t, KindAWS, `[]`, 200); ok.Status != Operational {
		t.Fatalf("%+v", ok)
	}
}

func TestGCPAzureSlackGitLab(t *testing.T) {
	g := check(t, KindGCP, `[{"external_desc":"BigQuery errors","begin":"2026-11-24T10:00:00Z","severity":"high","uri":"incidents/abc"},{"external_desc":"old","end":"2026-11-20T00:00:00Z"}]`, 200)
	if g.Status != Partial || len(g.Incidents) != 1 || g.Incidents[0].URL != "https://status.cloud.google.com/incidents/abc" {
		t.Fatalf("gcp %+v", g)
	}
	a := check(t, KindAzure, `<rss><channel><title>Azure Status</title></channel></rss>`, 200)
	if a.Status != Operational {
		t.Fatalf("azure %+v", a)
	}
	a2 := check(t, KindAzure, `<rss><channel><item><title>Storage in West Europe</title><link>https://x</link></item></channel></rss>`, 200)
	if a2.Status != Degraded || len(a2.Incidents) != 1 {
		t.Fatalf("azure issue %+v", a2)
	}
	s := check(t, KindSlack, `{"status":"active","active_incidents":[{"title":"Messages delayed","type":"outage","url":"https://slack-status.com/x"}]}`, 200)
	if s.Status != Partial {
		t.Fatalf("slack %+v", s)
	}
	gl := check(t, KindGitLab, `{"result":{"status_overall":{"status":"Operational","status_code":100}}}`, 200)
	if gl.Status != Operational {
		t.Fatalf("gitlab %+v", gl)
	}
}

func TestWatcherKeepsHistoryAndSortsWorstFirst(t *testing.T) {
	ok := serve(t, `{"status":{"indicator":"none","description":"ok"},"incidents":[]}`, 200)
	bad := serve(t, `{"status":{"indicator":"critical","description":"down"},"incidents":[]}`, 200)
	saved := Providers
	t.Cleanup(func() { Providers = saved })
	Providers = []Provider{
		{ID: "a", Name: "A", Kind: KindStatuspage, Feed: ok.URL},
		{ID: "b", Name: "B", Kind: KindStatuspage, Feed: bad.URL},
	}
	w := NewWatcher()
	w.Poll(context.Background())
	w.Poll(context.Background())
	list, at := w.Snapshot()
	if at.IsZero() || len(list) != 2 || list[0].ID != "b" || list[0].Status != Major || len(list[0].History) != 2 {
		t.Fatalf("%+v", list)
	}
}
