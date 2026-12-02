package router

import (
	"math"
	"testing"

	"go.opentelemetry.io/collector/pdata/pmetric"
)

func expPoint(md pmetric.Metrics, scale, offset int32, counts []uint64) pmetric.ExponentialHistogramDataPoint {
	m := md.ResourceMetrics().AppendEmpty().ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	m.SetName("latency")
	dp := m.SetEmptyExponentialHistogram().DataPoints().AppendEmpty()
	dp.SetScale(scale)
	dp.Positive().SetOffset(offset)
	dp.Positive().BucketCounts().FromRaw(counts)
	var n uint64
	for _, c := range counts {
		n += c
	}
	dp.SetCount(n)
	dp.SetZeroCount(0)
	return dp
}

// lower bound of bucket i at scale s: base^i, base = 2^(2^-s).
func lower(i, s int32) float64 { return math.Pow(2, float64(i)*math.Pow(2, -float64(s))) }

func TestCapExpScaleIsExact(t *testing.T) {
	md := pmetric.NewMetrics()
	// A single observation of 2000 ms at scale 20 (what an SDK sends for one value).
	idx := int32(math.Floor(math.Log2(2000) * math.Pow(2, 20)))
	dp := expPoint(md, 20, idx, []uint64{1})
	if got := CapExpScale(md, MaxExpScale); got != 1 {
		t.Fatalf("changed %d points", got)
	}
	if dp.Scale() != MaxExpScale || dp.Count() != 1 || dp.Positive().BucketCounts().Len() != 1 {
		t.Fatalf("scale %d count %d buckets %d", dp.Scale(), dp.Count(), dp.Positive().BucketCounts().Len())
	}
	lo, hi := lower(dp.Positive().Offset(), MaxExpScale), lower(dp.Positive().Offset()+1, MaxExpScale)
	if !(lo <= 2000 && 2000 < hi) || hi/lo > 1.0906 {
		t.Fatalf("2000 not in [%g, %g)", lo, hi)
	}
}

func TestCapExpScaleMergesAndKeepsTotals(t *testing.T) {
	md := pmetric.NewMetrics()
	// Scale 5 -> 3 merges groups of 4 buckets; offsets that are not multiples
	// of 4 and negative ones must floor.
	dp := expPoint(md, 5, -6, []uint64{1, 2, 3, 4, 5, 6, 7, 8, 9})
	CapExpScale(md, 3)
	// old indexes -6..2 -> new -2 (-6,-5), -1 (-4..-1), 0 (0..2)
	if dp.Positive().Offset() != -2 {
		t.Fatalf("offset %d", dp.Positive().Offset())
	}
	got := dp.Positive().BucketCounts().AsRaw()
	want := []uint64{1 + 2, 3 + 4 + 5 + 6, 7 + 8 + 9}
	if len(got) != len(want) {
		t.Fatalf("%v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%v want %v", got, want)
		}
	}
}

func TestCapExpScaleLeavesCoarseAndOtherMetrics(t *testing.T) {
	md := pmetric.NewMetrics()
	dp := expPoint(md, 2, 10, []uint64{1, 1})
	g := md.ResourceMetrics().At(0).ScopeMetrics().At(0).Metrics().AppendEmpty()
	g.SetEmptyGauge().DataPoints().AppendEmpty().SetDoubleValue(1)
	if CapExpScale(md, 3) != 0 || dp.Scale() != 2 || dp.Positive().Offset() != 10 {
		t.Fatal("coarse histograms and other metric types must be untouched")
	}
	empty := expPoint(md, 9, 1024, nil)
	CapExpScale(md, 3)
	if empty.Scale() != 3 || empty.Positive().Offset() != 16 {
		t.Fatalf("empty buckets: scale %d offset %d", empty.Scale(), empty.Positive().Offset())
	}
}
