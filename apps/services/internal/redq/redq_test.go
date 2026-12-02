package redq

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func q(by string) Q {
	return Q{By: by, Sel: ServerSel + `,service_name="a"`, Window: 15 * time.Minute}
}

func TestRateIsCountOverTheWholeWindow(t *testing.T) {
	got := q("service_name").Rate()
	want := `sum by (service_name) (sum_over_time(oop_red_calls_total{` + ServerSel + `,service_name="a"}[900s])) / 900`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	if strings.Contains(got, "rate(") || strings.Contains(got, "increase") {
		t.Fatal("delta metrics are summed over the window (rate()/increase() assume cumulative counters)")
	}
}

func TestNoGroupingAndOffset(t *testing.T) {
	x := Q{Sel: ServerSel, Window: time.Hour, Offset: time.Hour}
	if got := x.Count(); got != `sum(sum_over_time(oop_red_calls_total{`+ServerSel+`}[3600s] offset 3600s))` {
		t.Fatal(got)
	}
}

func TestErrorRatioUsesCountsAndDefaultsToZero(t *testing.T) {
	got := q("service_name").ErrorRatio()
	if !strings.Contains(got, `status_code="STATUS_CODE_ERROR"`) || !strings.Contains(got, " or ") || strings.Contains(got, "rate(") {
		t.Fatal(got)
	}
}

func TestQuantileMergesExplicitAndExponentialBuckets(t *testing.T) {
	got := q("span_name").Quantile(0.95)
	if !strings.HasPrefix(got, "histogram_quantile(0.95, sum by (le, vmrange, span_name) (sum_over_time(oop_red_duration_milliseconds_bucket{") {
		t.Fatal(got)
	}
	// No estimate replaces a missing quantile (wrong data is worse than none).
	if strings.Contains(got, " or ") || strings.Contains(got, "_sum{") {
		t.Fatal(got)
	}
	if got := q("").Quantile(0.5); !strings.Contains(got, "sum by (le, vmrange) (") {
		t.Fatal(got)
	}
}

func TestApdexStandard(t *testing.T) {
	got := q("service_name").Apdex()
	for _, want := range []string{"histogram_share(500,", "histogram_share(2000,", NotErrorSel, "_count{"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
	if strings.Contains(got, `le="2500"`) || strings.Contains(got, "rate(") {
		t.Fatal(got)
	}
}

// The RED counts are sums of delta samples, so every sample must survive the
// tenant VictoriaMetrics' deduplication: one flush per dedup interval. With
// spanmetrics flushing every 15 s and -dedup.minScrapeInterval=60s only the
// last delta of each minute was kept (600 calls read as 160).
func TestSpanmetricsFlushIsTheStorageResolution(t *testing.T) {
	root := filepath.Join("..", "..", "..", "..")
	read := func(path string) string {
		b, err := os.ReadFile(filepath.Join(root, path))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	check := func(what, src string, re *regexp.Regexp) {
		m := re.FindAllStringSubmatch(src, -1)
		if len(m) == 0 {
			t.Fatalf("%s: %s not found", what, re)
		}
		for _, x := range m {
			d, err := time.ParseDuration(x[1])
			if err != nil || d != Resolution {
				t.Errorf("%s: %s = %s, want %s (one delta sample per dedup interval)", what, re, x[1], Resolution)
			}
		}
	}
	flush := regexp.MustCompile(`metrics_flush_interval:\s*(\S+)`)
	check("dev/config/pipeline.yaml", read("dev/config/pipeline.yaml"), flush)
	tpl, err := filepath.Glob(filepath.Join(root, "infra/charts/tenant-stack/templates/*.yaml"))
	if err != nil || len(tpl) == 0 {
		t.Fatalf("tenant-stack templates: %v", err)
	}
	var all strings.Builder
	for _, f := range tpl {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		all.Write(b)
	}
	// Single-node, vmstorage and vmselect all deduplicate.
	dedup := regexp.MustCompile(`-dedup\.minScrapeInterval=(\w+)`)
	if n := len(dedup.FindAllString(all.String(), -1)); n < 3 {
		t.Errorf("tenant-stack: %d dedup flags, want single-node, vmstorage and vmselect", n)
	}
	check("tenant-stack", all.String(), dedup)
}
