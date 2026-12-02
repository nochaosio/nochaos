// Package anomaly finds values that left their usual band, the way Datadog
// Watchdog, Dynatrace Davis and New Relic's baselines flag them without a
// threshold someone typed. It is layer 0: plain numbers in, a verdict out.
//
// The baseline is robust: the median of the earlier points and the median
// absolute deviation (MAD, scaled by 1.4826 to match a standard deviation on
// normal data), so the spikes inside the baseline do not widen it. The
// current value is the mean of the last points; its score is how many
// deviations it sits from the median. A score alone is not enough: a signal
// must also move by a minimum that matters for its kind (Rules), so a flat
// series with a tiny wobble does not page anyone.
package anomaly

import (
	"math"
	"sort"
)

// Direction is which way a signal may go wrong.
type Direction int

const (
	Up   Direction = 1  // errors, latency: only a rise is bad
	Down Direction = -1 // only a drop is bad
	Both Direction = 0  // throughput: a drop or a spike
)

// Rules are the limits of one kind of signal.
type Rules struct {
	Direction Direction
	// MinAbs is the smallest absolute change that counts (1 percentage point
	// of errors, 20 ms of latency).
	MinAbs float64
	// MinRel is the smallest change relative to the baseline (0.3 = 30 %).
	MinRel float64
	// Floor is the smallest deviation used to score, so a perfectly flat
	// baseline does not turn any change into an infinite score.
	Floor float64
}

// Verdict is the outcome for one series.
type Verdict struct {
	Anomalous bool    `json:"anomalous"`
	Score     float64 `json:"score"`     // deviations from the median, signed
	Current   float64 `json:"current"`   // mean of the recent points
	Baseline  float64 `json:"baseline"`  // median of the earlier points
	Low       float64 `json:"low"`       // band: baseline - threshold * deviation
	High      float64 `json:"high"`      // band: baseline + threshold * deviation
	Direction string  `json:"direction"` // up, down or "" when inside the band
	Points    int     `json:"baseline_points"`
}

// MinBaseline is the number of baseline points under which nothing is judged.
const MinBaseline = 12

// Sensitivity maps a level to the score threshold.
func Sensitivity(level string) float64 {
	switch level {
	case "low":
		return 5
	case "high":
		return 2.5
	}
	return 3.5
}

// Median of xs (xs is not changed).
func Median(xs []float64) float64 {
	if len(xs) == 0 {
		return math.NaN()
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	m := len(s) / 2
	if len(s)%2 == 1 {
		return s[m]
	}
	return (s[m-1] + s[m]) / 2
}

// Detect judges the last `recent` values of xs against the ones before them.
// NaN and Inf values are skipped.
func Detect(xs []float64, recent int, threshold float64, r Rules) Verdict {
	clean := make([]float64, 0, len(xs))
	for _, x := range xs {
		if !math.IsNaN(x) && !math.IsInf(x, 0) {
			clean = append(clean, x)
		}
	}
	if recent < 1 {
		recent = 1
	}
	if len(clean) < MinBaseline+recent {
		return Verdict{Points: max(0, len(clean)-recent), Current: math.NaN(), Baseline: math.NaN()}
	}
	base := clean[:len(clean)-recent]
	cur := 0.0
	for _, x := range clean[len(clean)-recent:] {
		cur += x
	}
	cur /= float64(recent)
	med := Median(base)
	dev := make([]float64, len(base))
	for i, x := range base {
		dev[i] = math.Abs(x - med)
	}
	sigma := math.Max(1.4826*Median(dev), r.Floor)
	if sigma == 0 {
		sigma = math.SmallestNonzeroFloat64
	}
	v := Verdict{Current: cur, Baseline: med, Points: len(base),
		Low: med - threshold*sigma, High: med + threshold*sigma}
	v.Score = (cur - med) / sigma
	if math.IsInf(v.Score, 0) {
		v.Score = math.Copysign(1e9, v.Score)
	}
	change := cur - med
	big := math.Abs(change) >= r.MinAbs && (med == 0 || math.Abs(change)/math.Abs(med) >= r.MinRel)
	switch {
	case v.Score >= threshold && r.Direction != Down && big:
		v.Anomalous, v.Direction = true, "up"
	case v.Score <= -threshold && r.Direction != Up && big:
		v.Anomalous, v.Direction = true, "down"
	}
	return v
}
