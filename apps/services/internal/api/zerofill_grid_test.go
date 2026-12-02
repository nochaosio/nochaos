package api

import (
	"testing"
	"time"
)

// The backend answers on start + k*step; zeros must land on that grid, not
// on multiples of the step (that drew a zero between every two points).
func TestZeroFillKeepsTheSeriesGrid(t *testing.T) {
	at := time.Unix(1_000_015, 0) // start = at - 5m = 999_715: 15 s past a minute
	pts := [][2]float64{{999_715, 2}, {999_775, 3}, {999_895, 4}}
	got := zeroFill(pts, at, 5*time.Minute, time.Minute)
	want := [][2]float64{{999_715, 2}, {999_775, 3}, {999_835, 0}, {999_895, 4}, {999_955, 0}, {1_000_015, 0}}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("point %d: got %v, want %v (all %v)", i, got[i], want[i], got)
		}
	}
	// no point: the query's own grid
	if e := zeroFill(nil, at, 2*time.Minute, time.Minute); len(e) != 3 || e[0][0] != 999_895 {
		t.Fatalf("empty: %v", e)
	}
}
