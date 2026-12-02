package ids

import (
	"errors"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

func TestTenantID(t *testing.T) {
	for i := 0; i < 500; i++ {
		id := TenantID()
		if !ValidTenantID(id) {
			t.Fatalf("invalid id: %q", id)
		}
	}
	for _, bad := range []string{"", "1abcdefg", "abc", "abcdefghi", "Abcdefgh", "abc-defg"} {
		if ValidTenantID(bad) {
			t.Errorf("%q should be invalid", bad)
		}
	}
}

// The account class's prefix belongs to the accounts the edition creates.
func TestClassTenantID(t *testing.T) {
	t.Cleanup(func() { signals.SetClass(signals.AccountClass{}) })
	if _, err := ClassTenantID(); !errors.Is(err, ErrNoClass) {
		t.Fatalf("no class: %v", err)
	}
	signals.SetClass(signals.AccountClass{Prefix: "a"})
	for i := 0; i < 200; i++ {
		if id := TenantID(); id[0] == 'a' || !ValidTenantID(id) {
			t.Fatalf("TenantID %q took the class prefix", id)
		}
		id, err := ClassTenantID()
		if err != nil || id[0] != 'a' || !ValidTenantID(id) {
			t.Fatalf("ClassTenantID %q %v", id, err)
		}
	}
}
