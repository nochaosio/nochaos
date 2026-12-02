package edition

import (
	"context"
	"testing"
)

// The community edition keeps nothing in step with an organization's life.
func TestNoAccounts(t *testing.T) {
	a := AccountsOf(nil)
	if _, ok := a.(NoAccounts); !ok {
		t.Fatal("a nil Accounts is the community one")
	}
	if err := a.Changed(context.Background(), nil, "org", "status:active"); err != nil {
		t.Fatal(err)
	}
	if org, err := a.Verified(context.Background(), nil, "user"); org != "" || err != nil {
		t.Fatalf("a verification starts nothing in the community edition: %q %v", org, err)
	}
}
