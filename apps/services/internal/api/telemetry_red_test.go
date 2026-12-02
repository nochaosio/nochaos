package api

import (
	"testing"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/redq"
)

func TestZeroFillPutsCountsOnEveryStep(t *testing.T) {
	at := time.Unix(1_000_000_020, 0) // not a multiple of the step
	got := zeroFill([][2]float64{{999_999_990, 2}, {1_000_000_005, 1}}, at, time.Minute, 15*time.Second)
	// Steps from (at-60s) floored to 15 s: 999_999_960 .. 1_000_000_020.
	want := map[float64]float64{999_999_960: 0, 999_999_975: 0, 999_999_990: 2, 1_000_000_005: 1, 1_000_000_020: 0}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i, p := range got {
		if v, ok := want[p[0]]; !ok || v != p[1] {
			t.Fatalf("point %v unexpected (%v)", p, got)
		}
		if i > 0 && got[i-1][0] >= p[0] {
			t.Fatalf("not sorted: %v", got)
		}
	}
}

func TestZeroFillWithoutStepKeepsPoints(t *testing.T) {
	pts := [][2]float64{{1, 1}}
	if got := zeroFill(pts, time.Unix(10, 0), time.Minute, 0); len(got) != 1 {
		t.Fatalf("%v", got)
	}
}

func TestStepIsNeverFinerThanTheStoredSamples(t *testing.T) {
	for rng, want := range map[time.Duration]time.Duration{
		15 * time.Minute:    redq.Resolution,
		time.Hour:           time.Minute,
		6 * time.Hour:       6 * time.Minute,
		30 * 24 * time.Hour: 12 * time.Hour,
	} {
		if got := stepFor(rng); got != want {
			t.Errorf("stepFor(%s) = %s, want %s", rng, got, want)
		}
	}
}

func TestWithTotals(t *testing.T) {
	rows := withTotals([]REDRow{{RPS: 100.0 / 900, ErrorRate: 0.1}, {RPS: 0}}, 15*time.Minute)
	if rows[0].Requests != 100 || rows[0].Errors != 10 || rows[1].Requests != 0 || rows[1].Errors != 0 {
		t.Fatalf("totals %+v", rows)
	}
}
