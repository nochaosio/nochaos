package api

import "sort"

// latencyBoundsMS are the upper bounds (inclusive, milliseconds) of the
// latency histograms the Flink jobs write as bigint[] columns; the last
// bucket is everything above the last bound. They must stay equal to
// LatencyHistogram.BOUNDS_MS in apps/flink-jobs. (The RED metrics use
// exponential spanmetrics histograms, see package redq; these fixed bounds
// only describe the Flink tables.)
var latencyBoundsMS = []float64{5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000}

// histogram is a fixed-bound latency histogram read back from PostgreSQL.
type histogram []int64

// addHist adds b into a (growing a when needed) and returns it. Rows with a
// different length than expected are ignored, so a corrupt row cannot panic.
func addHist(a histogram, b []int64) histogram {
	if len(b) != len(latencyBoundsMS)+1 {
		return a
	}
	if a == nil {
		a = make(histogram, len(b))
	}
	for i, v := range b {
		a[i] += v
	}
	return a
}

func (h histogram) count() int64 {
	var n int64
	for _, v := range h {
		n += v
	}
	return n
}

// atOrUnder returns the requests at or under bound, which must be one of
// latencyBoundsMS; ok is false otherwise.
func (h histogram) atOrUnder(boundMS float64) (n int64, ok bool) {
	i := sort.SearchFloat64s(latencyBoundsMS, boundMS)
	if i >= len(latencyBoundsMS) || latencyBoundsMS[i] != boundMS {
		return 0, false
	}
	for j := 0; j <= i && j < len(h); j++ {
		n += h[j]
	}
	return n, true
}

// quantile interpolates inside the bucket that holds rank q (0..1); the open
// last bucket reports its lower bound. 0 when empty.
func (h histogram) quantile(q float64) float64 {
	total := h.count()
	if total == 0 {
		return 0
	}
	if q < 0 {
		q = 0
	}
	if q > 1 {
		q = 1
	}
	rank := q * float64(total)
	var seen int64
	for i, c := range h {
		if c == 0 {
			continue
		}
		if float64(seen+c) >= rank {
			lo := 0.0
			if i > 0 {
				lo = latencyBoundsMS[i-1]
			}
			if i >= len(latencyBoundsMS) {
				return lo
			}
			return lo + (latencyBoundsMS[i]-lo)*((rank-float64(seen))/float64(c))
		}
		seen += c
	}
	return latencyBoundsMS[len(latencyBoundsMS)-1]
}
