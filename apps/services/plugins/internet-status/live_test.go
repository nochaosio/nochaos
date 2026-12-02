package internetstatus

import (
	"context"
	"os"
	"testing"
)

// INTERNET_STATUS_LIVE=1 go test ./internal/netstatus -run Live -v: every real
// feed answers and parses (not run in CI: it needs the internet).
func TestLiveFeeds(t *testing.T) {
	if os.Getenv("INTERNET_STATUS_LIVE") == "" {
		t.Skip("set INTERNET_STATUS_LIVE=1 to read the real status feeds")
	}
	w := NewWatcher()
	w.Poll(context.Background())
	list, _ := w.Snapshot()
	for _, r := range list {
		t.Logf("%-28s %-15s %5d ms  %s %s", r.Name, r.Status, r.LatencyMS, r.Summary, r.Error)
		if r.Error != "" {
			t.Errorf("%s: %s", r.Name, r.Error)
		}
	}
}
