package api

import "testing"

// The invitation subject read "You were invited to  on nochaos" for a
// personal account, which has no organization name (QA 2026-11).
func TestAccountDisplayName(t *testing.T) {
	cases := []struct{ org, owner, tenant, want string }{
		{"Açaí & Cia", "ana", "abcdefgh", "Açaí & Cia"},
		{"", "ana", "abcdefgh", "ana's account"},
		{"  ", "ana", "abcdefgh", "ana's account"},
		{"", "", "abcdefgh", "account abcdefgh"},
	}
	for _, c := range cases {
		if got := accountDisplayName(c.org, c.owner, c.tenant); got != c.want {
			t.Errorf("%q/%q: got %q, want %q", c.org, c.owner, got, c.want)
		}
	}
}
