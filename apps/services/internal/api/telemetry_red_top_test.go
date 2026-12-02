package api

import "testing"

// At a thousand services the overview draws the busiest ones and sums the
// rest, instead of whatever came first.
func TestTopSeriesKeepsTheBusiestAndSumsTheRest(t *testing.T) {
	mk := func(name string, v float64) Series { return Series{Name: name, Points: [][2]float64{{1, v}, {2, v}}} }
	list := []Series{mk("a", 1), mk("b", 50), mk("c", 3), mk("d", 40), mk("e", 2)}
	got := topSeries(list, 2)
	if len(got) != 3 || got[0].Name != "b" || got[1].Name != "d" {
		t.Fatalf("top: %+v", got)
	}
	other := got[2]
	if other.Name != "other (3 services)" || len(other.Points) != 2 || other.Points[0][1] != 6 || other.Points[1][0] != 2 {
		t.Fatalf("other: %+v", other)
	}
	if small := topSeries(list[:2], 10); len(small) != 2 {
		t.Fatalf("few services stay as they are: %+v", small)
	}
}
