package metrics

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func scrape(r *Registry) string {
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	return rec.Body.String()
}

func TestCountersGaugesHistograms(t *testing.T) {
	r := New()
	r.Inc("req_total", "code", "200")
	r.Add("req_total", 2, "code", "200")
	r.Gauge("up", func() float64 { return 1 })
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			r.Observe("lat_seconds", float64(i)/100, "route", "/x") // 0 .. 0.99
		}(i)
	}
	wg.Wait()
	r.Observe("lat_seconds", 30, "route", "/x") // above the last bound
	out := scrape(r)
	for _, want := range []string{
		`req_total{code="200"} 3`, "up 1",
		`lat_seconds_bucket{route="/x",le="0.005"} 1`, // only 0
		`lat_seconds_bucket{route="/x",le="0.1"} 11`,  // 0 .. 0.10
		`lat_seconds_bucket{route="/x",le="1"} 100`,
		`lat_seconds_bucket{route="/x",le="+Inf"} 101`,
		`lat_seconds_count{route="/x"} 101`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestTypeAndHelpLines(t *testing.T) {
	r := New()
	r.Help("req_total", "Requests served.\nBy code.")
	r.Inc("req_total", "code", "200")
	r.Inc("req_total", "code", "500")
	r.Gauge("up", func() float64 { return 1 })
	r.Observe("lat_seconds", 0.2)
	want := `# HELP req_total Requests served.\nBy code.
# TYPE req_total counter
req_total{code="200"} 1
req_total{code="500"} 1
`
	out := scrape(r)
	if !strings.Contains(out, want) {
		t.Errorf("missing\n%s\nin:\n%s", want, out)
	}
	for _, want := range []string{
		"# TYPE up gauge\nup 1\n",
		"# TYPE lat_seconds histogram\nlat_seconds_bucket{le=\"0.005\"} 0\n",
		"lat_seconds_bucket{le=\"+Inf\"} 1\nlat_seconds_sum 0.2\nlat_seconds_count 1\n",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
	if strings.Count(out, "# TYPE") != 3 {
		t.Errorf("want one TYPE line per family:\n%s", out)
	}
}

func TestLabelEscaping(t *testing.T) {
	r := New()
	for _, v := range []string{`a"b`, `a\b`, "a\nb", "ação", "日本", "bad\xffutf8", "tab\there"} {
		r.Inc("esc_total", "v", v)
	}
	out := scrape(r)
	for _, want := range []string{
		`esc_total{v="a\"b"} 1`, `esc_total{v="a\\b"} 1`, `esc_total{v="a\nb"} 1`,
		`esc_total{v="ação"} 1`, `esc_total{v="日本"} 1`,
		"esc_total{v=\"bad�utf8\"} 1", "esc_total{v=\"tab\there\"} 1",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestHandlesHiddenUntilUsed(t *testing.T) {
	r := New()
	c := r.Counter("bound_total", "reason", "x")
	h := r.Histogram("bound_seconds", "route", "/x")
	if out := scrape(r); out != "" {
		t.Fatalf("unused handles published series:\n%s", out)
	}
	c.Inc()
	c.Add(2)
	h.Observe(0.3)
	r.Inc("bound_total", "reason", "x") // the same series as the handle
	out := scrape(r)
	for _, want := range []string{
		`bound_total{reason="x"} 4`, `bound_seconds_count{route="/x"} 1`,
		`bound_seconds_bucket{route="/x",le="0.25"} 0`, `bound_seconds_bucket{route="/x",le="0.5"} 1`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
	r.Add("zero_total", 0)
	if !strings.Contains(scrape(r), "zero_total 0\n") {
		t.Error("Add(0) must publish the series")
	}
}

func TestNoAllocs(t *testing.T) {
	r := New()
	c := r.Counter("a_total", "k", "v")
	h := r.Histogram("a_seconds", "k", "v")
	r.Inc("b_total", "route", "/x", "code", "200")
	r.Observe("b_seconds", 1, "route", "/x")
	r.Inc("c_total")
	r.Observe("c_seconds", 1)
	for name, f := range map[string]func(){
		"Counter.Inc":       func() { c.Inc() },
		"Histogram.Observe": func() { h.Observe(0.1) },
		"Registry.Inc":      func() { r.Inc("b_total", "route", "/x", "code", "200") },
		"Registry.Observe":  func() { r.Observe("b_seconds", 0.1, "route", "/x") },
		"Registry.Inc bare": func() { r.Inc("c_total") },
		"Registry.Obs bare": func() { r.Observe("c_seconds", 0.1) },
		"Code":              func() { _ = Code(503) },
	} {
		if n := testing.AllocsPerRun(100, f); n != 0 {
			t.Errorf("%s: %v allocs per call", name, n)
		}
	}
}

func TestCode(t *testing.T) {
	for _, c := range []int{0, 99, 100, 200, 404, 599, 600, 1000, -1} {
		if Code(c) != strconv.Itoa(c) {
			t.Errorf("Code(%d) = %q", c, Code(c))
		}
	}
}
