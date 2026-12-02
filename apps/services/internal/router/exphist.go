package router

import "go.opentelemetry.io/collector/pdata/pmetric"

// MaxExpScale is the finest exponential-histogram scale stored. VictoriaMetrics
// keeps each OTLP exponential bucket as a vmrange label printed with 4
// significant digits; at the high scales an SDK or the spanmetrics connector
// uses for few or identical observations (scale 20 for a single one) both
// bounds print the same, and histogram_quantile silently skips such
// zero-width buckets: one slow request per interval vanishes from p95
// (2 s requests read as 95 ms). Scale 3 is a fixed grid of
// buckets 2^(1/8) = 9% wide (<= 4.5% interpolation error), the same grid for
// every data point, so labels stay stable and sparse.
const MaxExpScale = 3

// CapExpScale downscales, in place, every exponential histogram data point
// finer than maxScale. Merging 2^shift adjacent buckets is exact (OTLP data
// model): counts, sum, min, max and the zero bucket are preserved. It returns
// the number of data points changed.
func CapExpScale(md pmetric.Metrics, maxScale int32) int {
	n := 0
	rms := md.ResourceMetrics()
	for i := 0; i < rms.Len(); i++ {
		sms := rms.At(i).ScopeMetrics()
		for j := 0; j < sms.Len(); j++ {
			ms := sms.At(j).Metrics()
			for k := 0; k < ms.Len(); k++ {
				m := ms.At(k)
				if m.Type() != pmetric.MetricTypeExponentialHistogram {
					continue
				}
				dps := m.ExponentialHistogram().DataPoints()
				for d := 0; d < dps.Len(); d++ {
					dp := dps.At(d)
					if dp.Scale() <= maxScale {
						continue
					}
					shift := uint(dp.Scale() - maxScale)
					downscale(dp.Positive(), shift)
					downscale(dp.Negative(), shift)
					dp.SetScale(maxScale)
					n++
				}
			}
		}
	}
	return n
}

// downscale merges buckets: index i at the old scale becomes i >> shift (an
// arithmetic shift, so negative indexes floor as the data model requires).
func downscale(b pmetric.ExponentialHistogramDataPointBuckets, shift uint) {
	counts := b.BucketCounts()
	if counts.Len() == 0 {
		b.SetOffset(b.Offset() >> shift)
		return
	}
	first := b.Offset() >> shift
	last := (b.Offset() + int32(counts.Len()) - 1) >> shift
	merged := make([]uint64, last-first+1)
	for i := 0; i < counts.Len(); i++ {
		idx := (b.Offset() + int32(i)) >> shift
		merged[idx-first] += counts.At(i)
	}
	b.SetOffset(first)
	b.BucketCounts().FromRaw(merged)
}
