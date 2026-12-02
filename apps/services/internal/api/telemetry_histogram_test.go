package api

import "testing"

func TestHistogramMatchesFlinkLayout(t *testing.T) {
	var h histogram
	row := make([]int64, len(latencyBoundsMS)+1)
	row[2] = 90 // (10, 25]
	row[6] = 10 // (250, 500]
	h = addHist(h, row)
	h = addHist(h, []int64{1, 2}) // wrong length: ignored
	if h.count() != 100 {
		t.Fatalf("count %d", h.count())
	}
	if n, ok := h.atOrUnder(25); !ok || n != 90 {
		t.Fatalf("atOrUnder(25) = %d %v", n, ok)
	}
	if _, ok := h.atOrUnder(30); ok {
		t.Fatal("30 is not a bound")
	}
	if p := h.quantile(0.5); p <= 10 || p > 25 {
		t.Fatalf("p50 %v", p)
	}
	if p := h.quantile(0.95); p <= 250 || p > 500 {
		t.Fatalf("p95 %v", p)
	}
	if (histogram{}).quantile(0.9) != 0 {
		t.Fatal("empty histogram")
	}
	top := make([]int64, len(latencyBoundsMS)+1)
	top[len(top)-1] = 3
	if p := addHist(nil, top).quantile(2); p != 10000 {
		t.Fatalf("open bucket %v", p)
	}
}
