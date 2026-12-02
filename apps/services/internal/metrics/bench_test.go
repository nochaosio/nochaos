package metrics

import (
	"strconv"
	"testing"
)

// The by-name benchmarks use the variadic API, as most call sites do.

func BenchmarkInc(b *testing.B) {
	r := New()
	b.ReportAllocs()
	for b.Loop() {
		r.Inc("oop_bench_total")
	}
}

func BenchmarkIncLabels(b *testing.B) {
	r := New()
	b.ReportAllocs()
	for b.Loop() {
		r.Inc("oop_bench_total", "route", "/v1/traces", "code", "200")
	}
}

func BenchmarkAddLabels(b *testing.B) {
	r := New()
	b.ReportAllocs()
	for b.Loop() {
		r.Add("oop_bench_bytes_total", 512, "backend", "traces")
	}
}

func BenchmarkObserveLabels(b *testing.B) {
	r := New()
	b.ReportAllocs()
	for b.Loop() {
		r.Observe("oop_bench_seconds", 0.042, "route", "/v1/traces")
	}
}

func BenchmarkIncLabelsParallel(b *testing.B) {
	r := New()
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			r.Inc("oop_bench_total", "route", "/v1/traces", "code", "200")
		}
	})
}

func BenchmarkObserveLabelsParallel(b *testing.B) {
	r := New()
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			r.Observe("oop_bench_seconds", 0.042, "route", "/v1/traces")
		}
	})
}

// Many distinct series, as the request counters of a busy service have.
func BenchmarkIncManySeriesParallel(b *testing.B) {
	r := New()
	routes := make([]string, 64)
	for i := range routes {
		routes[i] = "/v1/route/" + strconv.Itoa(i)
	}
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			r.Inc("oop_bench_total", "route", routes[i&63], "code", "200")
			i++
		}
	})
}

// Pre-bound handles, as the request paths use them.

func BenchmarkCounterInc(b *testing.B) {
	c := New().Counter("oop_bench_total", "route", "/v1/traces", "code", "200")
	b.ReportAllocs()
	for b.Loop() {
		c.Inc()
	}
}

func BenchmarkHistogramObserve(b *testing.B) {
	h := New().Histogram("oop_bench_seconds", "route", "/v1/traces")
	b.ReportAllocs()
	for b.Loop() {
		h.Observe(0.042)
	}
}

func BenchmarkCounterIncParallel(b *testing.B) {
	c := New().Counter("oop_bench_total", "route", "/v1/traces", "code", "200")
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			c.Inc()
		}
	})
}

func BenchmarkHistogramObserveParallel(b *testing.B) {
	h := New().Histogram("oop_bench_seconds", "route", "/v1/traces")
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			h.Observe(0.042)
		}
	})
}

func BenchmarkScrape(b *testing.B) {
	r := New()
	for i := range 64 {
		route := "/v1/route/" + strconv.Itoa(i)
		r.Inc("oop_bench_total", "route", route, "code", "200")
		r.Observe("oop_bench_seconds", 0.042, "route", route)
	}
	b.ReportAllocs()
	for b.Loop() {
		_ = scrape(r)
	}
}
