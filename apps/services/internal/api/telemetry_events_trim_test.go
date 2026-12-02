package api

import (
	"reflect"
	"testing"
)

func TestPartsToDropKeepsNewestAndFitsShare(t *testing.T) {
	parts := []eventPart{{"20261030", 40}, {"20261031", 30}, {"20261101", 20}, {"20261102", 10}}
	if got := partsToDrop(parts, 100); len(got) != 0 {
		t.Fatalf("fits: %v", got)
	}
	if got := partsToDrop(parts, 50); !reflect.DeepEqual(got, []string{"20261030", "20261031"}) {
		t.Fatalf("oldest first until it fits: %v", got)
	}
	if got := partsToDrop(parts, 1); !reflect.DeepEqual(got, []string{"20261030", "20261031", "20261101"}) {
		t.Fatalf("never the newest partition: %v", got)
	}
	if got := partsToDrop([]eventPart{{"x'; DROP", 100}, {"20261102", 10}}, 1); len(got) != 0 {
		t.Fatalf("an id that is not a day is never sent: %v", got)
	}
}
