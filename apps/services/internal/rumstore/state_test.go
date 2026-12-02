package rumstore

import (
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/rum"
)

func TestSeenTreatsOnlyAppliedBatchesAsDuplicates(t *testing.T) {
	st := State{NextSeq: 5, Missing: []int32{2}}
	for seq, want := range map[int]bool{1: true, 2: false, 3: true, 4: true, 5: false, 9: false} {
		if got := st.Seen(seq); got != want {
			t.Errorf("seq %d: seen=%v, want %v", seq, got, want)
		}
	}
}

func TestChunksAreStreamedInSequenceOrder(t *testing.T) {
	c := []rum.ChunkRef{{Seq: 1}, {Seq: 3}, {Seq: 2}}
	sortChunks(c)
	if c[0].Seq != 1 || c[1].Seq != 2 || c[2].Seq != 3 {
		t.Fatalf("order %v", c)
	}
}
