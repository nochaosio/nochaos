package anomaly

import (
	"math"
	"testing"
)

func noisy(n int, base, amp float64) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = base + amp*math.Sin(float64(i)*1.7)
	}
	return out
}

var errRules = Rules{Direction: Up, MinAbs: 0.01, MinRel: 0.5, Floor: 0.002}

func TestSpikeIsFlagged(t *testing.T) {
	xs := append(noisy(60, 0.02, 0.003), 0.15, 0.17, 0.16)
	v := Detect(xs, 3, 3.5, errRules)
	if !v.Anomalous || v.Direction != "up" || v.Score < 10 || math.Abs(v.Baseline-0.02) > 0.003 {
		t.Fatalf("spike: %+v", v)
	}
	if v.High <= v.Baseline || v.Low >= v.Baseline {
		t.Fatalf("band: %+v", v)
	}
}

func TestNoiseIsNot(t *testing.T) {
	xs := noisy(63, 0.02, 0.003)
	if v := Detect(xs, 3, 3.5, errRules); v.Anomalous {
		t.Fatalf("noise flagged: %+v", v)
	}
}

func TestOutliersInBaselineDoNotWidenIt(t *testing.T) {
	xs := noisy(60, 100, 2)
	xs[10], xs[30] = 900, 1000 // two old spikes
	xs = append(xs, 160, 165, 170)
	r := Rules{Direction: Up, MinAbs: 20, MinRel: 0.2, Floor: 1}
	if v := Detect(xs, 3, 3.5, r); !v.Anomalous {
		t.Fatalf("median/MAD should ignore old spikes: %+v", v)
	}
}

func TestDirectionAndMinimums(t *testing.T) {
	drop := append(noisy(60, 50, 1), 5, 4, 6)
	if v := Detect(drop, 3, 3.5, Rules{Direction: Up, MinRel: 0.3}); v.Anomalous {
		t.Fatalf("a drop of an up-only signal: %+v", v)
	}
	if v := Detect(drop, 3, 3.5, Rules{Direction: Both, MinRel: 0.3}); !v.Anomalous || v.Direction != "down" {
		t.Fatalf("throughput drop: %+v", v)
	}
	// Flat baseline, tiny absolute move: big score but under MinAbs.
	flat := append(make([]float64, 60), 0.001, 0.001, 0.001)
	if v := Detect(flat, 3, 3.5, errRules); v.Anomalous {
		t.Fatalf("under MinAbs: %+v", v)
	}
}

func TestTooFewPoints(t *testing.T) {
	v := Detect([]float64{1, 2, 3, math.NaN(), 50}, 1, 3.5, errRules)
	if v.Anomalous || !math.IsNaN(v.Current) || v.Points != 3 {
		t.Fatalf("short series: %+v", v)
	}
}

func TestSensitivity(t *testing.T) {
	if Sensitivity("low") <= Sensitivity("") || Sensitivity("high") >= Sensitivity("medium") {
		t.Fatal("low is stricter than medium, high looser")
	}
}
